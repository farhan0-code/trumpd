use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer as sol_transfer, Transfer as SolTransfer};
use anchor_spl::token::{self, Token, TokenAccount, Transfer};
use trumpd_engine::elo::{update_pair, START_RATING};
use trumpd_engine::BattleState;

use crate::constants::*;
use crate::errors::TrumpdError;
use crate::instructions::vault::accrue_deck_inner;
use crate::state::{
    match_status, verify_player_or_session, DeckAccount, MatchAccount, MatchSecret, PlayerProfile,
    ProtocolConfig, RateOracle, YieldEscrowState,
};

/// Centralizes stake release + lock clearing across D4 fallback, expire, and reclaim (SM-059).
fn release_deck_stake(deck: &mut DeckAccount, es: &mut YieldEscrowState) -> Result<u64> {
    let rel = deck.locked;
    if rel > 0 {
        deck.locked = 0;
        deck.escrow_balance = deck
            .escrow_balance
            .checked_add(rel)
            .ok_or(TrumpdError::MathOverflow)?;
        es.total_locked = es
            .total_locked
            .checked_sub(rel)
            .ok_or(TrumpdError::MathOverflow)?;
        es.total_balances = es
            .total_balances
            .checked_add(rel)
            .ok_or(TrumpdError::MathOverflow)?;
    }
    Ok(rel)
}

pub fn create_challenge_handler(
    ctx: Context<CreateChallenge>,
    expected_opponent: Pubkey,
    commit_a: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let deck_a = &mut ctx.accounts.deck_a;
    verify_player_or_session(
        &ctx.accounts.signer,
        deck_a.owner,
        ctx.accounts.session_token.as_deref(),
        now,
    )?;

    require!(!deck_a.retired, TrumpdError::DeckRetired);
    require!(deck_a.locked == 0 && deck_a.active_match == 0, TrumpdError::DeckLockedOrActive);
    require!(expected_opponent != deck_a.owner, TrumpdError::SelfChallenge);

    let cfg = &mut ctx.accounts.config;
    cfg.match_count = cfg.match_count.checked_add(1).ok_or(TrumpdError::MathOverflow)?;
    let match_id = cfg.match_count;

    let es = &mut ctx.accounts.escrow_state;
    accrue_deck_inner(deck_a, &ctx.accounts.oracle, es, now)?;

    let stake = deck_a.deposit_value_usd / 1000;
    let mut locked_a = 0u64;
    if stake > 0 && deck_a.escrow_balance >= stake {
        deck_a.escrow_balance -= stake;
        deck_a.locked = stake;
        es.total_balances -= stake;
        es.total_locked = es.total_locked.checked_add(stake).ok_or(TrumpdError::MathOverflow)?;
        locked_a = stake;
    }
    deck_a.active_match = match_id;

    let m = &mut ctx.accounts.match_account;
    m.match_id = match_id;
    m.deck_a = deck_a.deck_id;
    m.deck_b = 0;
    m.tier_a = deck_a.tier;
    m.tier_b = 0;
    m.player_a = deck_a.owner;
    m.player_b = Pubkey::default();
    m.expected_opponent = expected_opponent;
    m.stake_a = locked_a;
    m.stake_b = 0;
    m.seed = [0u8; 32];
    m.status = match_status::OPEN;
    m.created_at = now;
    m.accepted_at = 0;
    m.winner_side = 2;
    m.winner = Pubkey::default();
    m.rounds = 0;
    m.hp_share_a = 0;
    m.hp_share_b = 0;
    m.crank_task_id = 0;
    m.crank_active = false;
    m.vrf_requested = false;
    m.delegated_to_er = false;
    m.battle = BattleState::default();
    m.bump = ctx.bumps.match_account;

    let sec = &mut ctx.accounts.match_secret;
    sec.match_id = match_id;
    sec.authority = deck_a.owner;
    sec.player_b = Pubkey::default();
    sec.commit_a = commit_a;
    sec.commit_b = [0u8; 32];
    sec.salt_a = [0u8; 32];
    sec.salt_b = [0u8; 32];
    sec.revealed_a = commit_a == [0u8; 32];
    sec.revealed_b = false;
    sec.sealed = false;
    sec.bump = ctx.bumps.match_secret;

    // Pre-fund MatchSecret PDA on L1 so TEE PER can create its EphemeralPermission inside Intel TDX
    sol_transfer(
        CpiContext::new(
            ctx.accounts.system_program.key(),
            SolTransfer {
                from: ctx.accounts.payer.to_account_info(),
                to: ctx.accounts.match_secret.to_account_info(),
            },
        ),
        EPHEMERAL_RENT_BUFFER,
    )?;

    emit!(ChallengeCreated {
        match_id,
        deck_a: deck_a.deck_id,
        player_a: deck_a.owner,
        expected_opponent,
        stake_a: locked_a,
    });
    Ok(())
}

pub fn accept_challenge_handler(
    ctx: Context<AcceptChallenge>,
    commit_b: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let m = &mut ctx.accounts.match_account;
    let deck_a = &mut ctx.accounts.deck_a;
    let deck_b = &mut ctx.accounts.deck_b;

    require!(m.status == match_status::OPEN, TrumpdError::InvalidMatchPhase);
    require!(now < m.created_at + CHALLENGE_TTL, TrumpdError::ChallengeExpired);
    require!(!deck_a.retired && !deck_b.retired, TrumpdError::DeckRetired);
    require!(deck_b.locked == 0 && deck_b.active_match == 0, TrumpdError::DeckLockedOrActive);
    require!(deck_b.owner != m.player_a, TrumpdError::SelfChallenge);

    if m.expected_opponent != Pubkey::default() {
        require_keys_eq!(deck_b.owner, m.expected_opponent, TrumpdError::WrongOpponent);
    }

    verify_player_or_session(
        &ctx.accounts.signer,
        deck_b.owner,
        ctx.accounts.session_token.as_deref(),
        now,
    )?;

    let es = &mut ctx.accounts.escrow_state;
    accrue_deck_inner(deck_b, &ctx.accounts.oracle, es, now)?;

    let stake_b = deck_b.deposit_value_usd / 1000;
    let staked = m.stake_a > 0 && stake_b > 0 && deck_b.escrow_balance >= stake_b;
    if staked {
        deck_b.escrow_balance -= stake_b;
        deck_b.locked = stake_b;
        es.total_balances -= stake_b;
        es.total_locked = es.total_locked.checked_add(stake_b).ok_or(TrumpdError::MathOverflow)?;
        m.stake_b = stake_b;
    } else if m.stake_a > 0 {
        release_deck_stake(deck_a, es)?;
        m.stake_a = 0;
    }

    deck_b.active_match = m.match_id;
    m.deck_b = deck_b.deck_id;
    m.tier_b = deck_b.tier;
    m.player_b = deck_b.owner;
    m.accepted_at = now;
    m.status = match_status::ACCEPTED;

    let sec = &mut ctx.accounts.match_secret;
    sec.player_b = deck_b.owner;
    sec.commit_b = commit_b;
    sec.revealed_b = commit_b == [0u8; 32];

    emit!(ChallengeAccepted {
        match_id: m.match_id,
        deck_b: deck_b.deck_id,
        player_b: deck_b.owner,
        staked,
    });
    Ok(())
}

pub fn expire_challenge_handler(ctx: Context<ExpireChallenge>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let m = &mut ctx.accounts.match_account;
    let deck_a = &mut ctx.accounts.deck_a;
    let es = &mut ctx.accounts.escrow_state;

    require!(m.status == match_status::OPEN, TrumpdError::InvalidMatchPhase);
    require!(now >= m.created_at + CHALLENGE_TTL, TrumpdError::ChallengeNotExpired);

    if m.stake_a > 0 {
        release_deck_stake(deck_a, es)?;
    }
    deck_a.active_match = 0;
    m.status = match_status::EXPIRED;

    emit!(MatchExpired { match_id: m.match_id });
    Ok(())
}

pub fn settle_match_handler(ctx: Context<SettleMatch>) -> Result<()> {
    let cfg = &mut ctx.accounts.config;
    let es = &mut ctx.accounts.escrow_state;
    let m = &mut ctx.accounts.match_account;
    let deck_a = &mut ctx.accounts.deck_a;
    let deck_b = &mut ctx.accounts.deck_b;

    require!(m.status == match_status::BATTLE_COMPLETE, TrumpdError::InvalidMatchPhase);
    require!(deck_a.active_match == m.match_id && deck_b.active_match == m.match_id, TrumpdError::InvalidMatchPhase);

    if m.stake_a > 0 {
        let locked_a = deck_a.locked;
        let locked_b = deck_b.locked;
        deck_a.locked = 0;
        deck_b.locked = 0;
        es.total_locked -= locked_a + locked_b;

        if m.winner_side == 2 {
            deck_a.escrow_balance = deck_a.escrow_balance.checked_add(locked_a).ok_or(TrumpdError::MathOverflow)?;
            deck_b.escrow_balance = deck_b.escrow_balance.checked_add(locked_b).ok_or(TrumpdError::MathOverflow)?;
            es.total_balances = es.total_balances.checked_add(locked_a + locked_b).ok_or(TrumpdError::MathOverflow)?;
        } else {
            let (win_deck, own, lost) = if m.winner_side == 0 {
                (deck_a, locked_a, locked_b)
            } else {
                (deck_b, locked_b, locked_a)
            };
            let prize = (lost * 5) / 100;
            let payout = own + lost - prize;
            win_deck.escrow_balance = win_deck.escrow_balance.checked_add(payout).ok_or(TrumpdError::MathOverflow)?;
            es.total_balances = es.total_balances.checked_add(payout).ok_or(TrumpdError::MathOverflow)?;

            if prize > 0 {
                cfg.prize_pool = cfg.prize_pool.checked_add(prize).ok_or(TrumpdError::MathOverflow)?;
                let escrow_seeds: &[&[u8]] = &[ESCROW_AUTH_SEED, &[ctx.bumps.escrow_auth]];
                token::transfer(
                    CpiContext::new_with_signer(
                        ctx.accounts.token_program.key(),
                        Transfer {
                            from: ctx.accounts.escrow_tusd.to_account_info(),
                            to: ctx.accounts.prize_tusd.to_account_info(),
                            authority: ctx.accounts.escrow_auth.to_account_info(),
                        },
                        &[escrow_seeds],
                    ),
                    prize,
                )?;
            }
        }
    }

    ctx.accounts.deck_a.active_match = 0;
    ctx.accounts.deck_b.active_match = 0;

    let pa = &mut ctx.accounts.profile_a;
    if pa.owner == Pubkey::default() {
        pa.owner = m.player_a;
        pa.rating = START_RATING;
        pa.bump = ctx.bumps.profile_a;
    }
    let pb = &mut ctx.accounts.profile_b;
    if pb.owner == Pubkey::default() {
        pb.owner = m.player_b;
        pb.rating = START_RATING;
        pb.bump = ctx.bumps.profile_b;
    }

    let (new_a, new_b) = update_pair(pa.rating, pb.rating, m.winner_side);
    pa.rating = new_a;
    pb.rating = new_b;
    pa.matches_played += 1;
    pb.matches_played += 1;
    match m.winner_side {
        0 => pa.wins += 1,
        1 => pb.wins += 1,
        _ => {
            pa.draws += 1;
            pb.draws += 1;
        }
    }

    m.status = match_status::SETTLED;

    emit!(MatchSettled {
        match_id: m.match_id,
        winner: m.winner,
        winner_side: m.winner_side,
        rounds: m.rounds,
        hp_share_a: m.hp_share_a,
        hp_share_b: m.hp_share_b,
        rating_a: new_a,
        rating_b: new_b,
    });
    Ok(())
}

/// L1 safety escape hatch: if a delegated match failed on ER and was reclaimed to L1 without
/// reaching `BATTLE_COMPLETE` after `RECLAIM_TIMEOUT_SECS`, safely refund locked yield & unlock decks.
pub fn reclaim_stuck_match_handler(ctx: Context<ReclaimStuckMatch>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let m = &mut ctx.accounts.match_account;
    let deck_a = &mut ctx.accounts.deck_a;
    let deck_b = &mut ctx.accounts.deck_b;
    let es = &mut ctx.accounts.escrow_state;

    require!(
        matches!(
            m.status,
            match_status::ACCEPTED | match_status::VRF_PENDING | match_status::CRANKING
        ),
        TrumpdError::InvalidMatchPhase
    );
    require!(now >= m.accepted_at + RECLAIM_TIMEOUT_SECS, TrumpdError::ReclaimTooEarly);

    release_deck_stake(deck_a, es)?;
    release_deck_stake(deck_b, es)?;

    deck_a.active_match = 0;
    deck_b.active_match = 0;
    m.status = match_status::RECLAIMED;

    emit!(MatchReclaimed { match_id: m.match_id });
    Ok(())
}

#[event]
pub struct ChallengeCreated {
    pub match_id: u64,
    pub deck_a: u64,
    pub player_a: Pubkey,
    pub expected_opponent: Pubkey,
    pub stake_a: u64,
}

#[event]
pub struct ChallengeAccepted {
    pub match_id: u64,
    pub deck_b: u64,
    pub player_b: Pubkey,
    pub staked: bool,
}

#[event]
pub struct MatchExpired {
    pub match_id: u64,
}

#[event]
pub struct MatchSettled {
    pub match_id: u64,
    pub winner: Pubkey,
    pub winner_side: u8,
    pub rounds: u8,
    pub hp_share_a: u16,
    pub hp_share_b: u16,
    pub rating_a: u32,
    pub rating_b: u32,
}

#[event]
pub struct MatchReclaimed {
    pub match_id: u64,
}

#[derive(Accounts)]
pub struct CreateChallenge<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub signer: Signer<'info>,
    /// CHECK: Optional MagicBlock SessionTokenV2 PDA validated in handler
    pub session_token: Option<UncheckedAccount<'info>>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(seeds = [ORACLE_SEED], bump = oracle.bump)]
    pub oracle: Box<Account<'info, RateOracle>>,
    #[account(mut, seeds = [ESCROW_STATE_SEED], bump = escrow_state.bump)]
    pub escrow_state: Box<Account<'info, YieldEscrowState>>,
    #[account(mut, seeds = [DECK_SEED, &deck_a.deck_id.to_le_bytes()], bump = deck_a.bump)]
    pub deck_a: Box<Account<'info, DeckAccount>>,
    #[account(
        init,
        payer = payer,
        space = 8 + MatchAccount::INIT_SPACE,
        seeds = [MATCH_SEED, &(config.match_count + 1).to_le_bytes()],
        bump
    )]
    pub match_account: Box<Account<'info, MatchAccount>>,
    #[account(
        init,
        payer = payer,
        space = 8 + MatchSecret::INIT_SPACE,
        seeds = [SECRET_SEED, &(config.match_count + 1).to_le_bytes()],
        bump
    )]
    pub match_secret: Box<Account<'info, MatchSecret>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptChallenge<'info> {
    pub signer: Signer<'info>,
    /// CHECK: Optional MagicBlock SessionTokenV2 PDA validated in handler
    pub session_token: Option<UncheckedAccount<'info>>,
    #[account(seeds = [ORACLE_SEED], bump = oracle.bump)]
    pub oracle: Box<Account<'info, RateOracle>>,
    #[account(mut, seeds = [ESCROW_STATE_SEED], bump = escrow_state.bump)]
    pub escrow_state: Box<Account<'info, YieldEscrowState>>,
    #[account(mut, seeds = [DECK_SEED, &match_account.deck_a.to_le_bytes()], bump = deck_a.bump)]
    pub deck_a: Box<Account<'info, DeckAccount>>,
    #[account(mut, seeds = [DECK_SEED, &deck_b.deck_id.to_le_bytes()], bump = deck_b.bump)]
    pub deck_b: Box<Account<'info, DeckAccount>>,
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Box<Account<'info, MatchAccount>>,
    #[account(mut, seeds = [SECRET_SEED, &match_account.match_id.to_le_bytes()], bump = match_secret.bump)]
    pub match_secret: Box<Account<'info, MatchSecret>>,
}

#[derive(Accounts)]
pub struct ExpireChallenge<'info> {
    #[account(mut, seeds = [ESCROW_STATE_SEED], bump = escrow_state.bump)]
    pub escrow_state: Account<'info, YieldEscrowState>,
    #[account(mut, seeds = [DECK_SEED, &match_account.deck_a.to_le_bytes()], bump = deck_a.bump)]
    pub deck_a: Account<'info, DeckAccount>,
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Account<'info, MatchAccount>,
}

#[derive(Accounts)]
pub struct SettleMatch<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(mut, seeds = [ESCROW_STATE_SEED], bump = escrow_state.bump)]
    pub escrow_state: Box<Account<'info, YieldEscrowState>>,
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Box<Account<'info, MatchAccount>>,
    #[account(mut, seeds = [DECK_SEED, &match_account.deck_a.to_le_bytes()], bump = deck_a.bump)]
    pub deck_a: Box<Account<'info, DeckAccount>>,
    #[account(mut, seeds = [DECK_SEED, &match_account.deck_b.to_le_bytes()], bump = deck_b.bump)]
    pub deck_b: Box<Account<'info, DeckAccount>>,
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + PlayerProfile::INIT_SPACE,
        seeds = [PLAYER_SEED, match_account.player_a.as_ref()],
        bump
    )]
    pub profile_a: Box<Account<'info, PlayerProfile>>,
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + PlayerProfile::INIT_SPACE,
        seeds = [PLAYER_SEED, match_account.player_b.as_ref()],
        bump
    )]
    pub profile_b: Box<Account<'info, PlayerProfile>>,
    /// CHECK: Escrow PDA signer
    #[account(seeds = [ESCROW_AUTH_SEED], bump)]
    pub escrow_auth: UncheckedAccount<'info>,
    #[account(mut, seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_ESCROW_TUSD]], bump)]
    pub escrow_tusd: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_PRIZE_TUSD]], bump)]
    pub prize_tusd: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ReclaimStuckMatch<'info> {
    #[account(mut, seeds = [ESCROW_STATE_SEED], bump = escrow_state.bump)]
    pub escrow_state: Account<'info, YieldEscrowState>,
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Account<'info, MatchAccount>,
    #[account(mut, seeds = [DECK_SEED, &match_account.deck_a.to_le_bytes()], bump = deck_a.bump)]
    pub deck_a: Account<'info, DeckAccount>,
    #[account(mut, seeds = [DECK_SEED, &match_account.deck_b.to_le_bytes()], bump = deck_b.bump)]
    pub deck_b: Account<'info, DeckAccount>,
}

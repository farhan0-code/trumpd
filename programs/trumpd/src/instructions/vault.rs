use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke;
use anchor_lang::system_program::{create_account, CreateAccount};
use anchor_spl::associated_token::{self, AssociatedToken, Create as CreateAta};
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use anchor_spl::token_2022::{
    self, spl_token_2022::{extension::ExtensionType, instruction::initialize_non_transferable_mint, state::Mint as Spl2022Mint},
    InitializeMint2, MintTo, Token2022,
};

use crate::constants::*;
use crate::errors::TrumpdError;
use crate::state::{DeckAccount, OwnerDecks, ProtocolConfig, RateOracle, YieldEscrowState};

pub fn usd_value_for(asset: u8, amount: u64, gold_price_usd_1e6: u64) -> Result<u64> {
    if asset == 0 {
        return Ok(amount);
    }
    let val = u128::from(amount)
        .checked_mul(u128::from(gold_price_usd_1e6))
        .ok_or(TrumpdError::MathOverflow)?
        / ONE_TGOLD;
    u64::try_from(val).map_err(|_| TrumpdError::MathOverflow.into())
}

pub fn accrue_deck_inner(
    deck: &mut DeckAccount,
    oracle: &RateOracle,
    escrow: &mut YieldEscrowState,
    now: i64,
) -> Result<u64> {
    if deck.retired {
        return Ok(0);
    }
    let cumulative = oracle.cumulative_of(deck.tier, now);
    let delta = cumulative.saturating_sub(deck.last_cumulative);
    let pending_u128 = u128::from(deck.deposit_value_usd)
        .checked_mul(delta)
        .ok_or(TrumpdError::MathOverflow)?
        / YEAR_BPS;
    let pending = u64::try_from(pending_u128).unwrap_or(u64::MAX);
    deck.last_cumulative = cumulative;

    let paid = pending.min(escrow.reserve);
    if paid > 0 {
        escrow.reserve -= paid;
        escrow.total_balances = escrow
            .total_balances
            .checked_add(paid)
            .ok_or(TrumpdError::MathOverflow)?;
        deck.escrow_balance = deck
            .escrow_balance
            .checked_add(paid)
            .ok_or(TrumpdError::MathOverflow)?;
    }
    if paid < pending {
        emit!(ReserveShort {
            deck_id: deck.deck_id,
            shortfall: pending - paid,
        });
    }
    Ok(paid)
}

pub fn deposit_deck_handler(
    ctx: Context<DepositDeck>,
    tier: u8,
    asset: u8,
    amount: u64,
) -> Result<()> {
    require!(tier < 3, TrumpdError::InvalidTier);
    require!(asset < 2, TrumpdError::InvalidAsset);
    require!(amount > 0, TrumpdError::ZeroAmount);

    let cfg = &mut ctx.accounts.config;
    let oracle = &ctx.accounts.oracle;
    let owner_decks = &mut ctx.accounts.owner_decks;
    require!(owner_decks.active_count < MAX_ACTIVE_DECKS, TrumpdError::MaxDecksReached);

    let expected_mint = if asset == 0 { cfg.tusd_mint } else { cfg.tgold_mint };
    require_keys_eq!(ctx.accounts.deposit_mint.key(), expected_mint, TrumpdError::InvalidAsset);
    let expected_role = if asset == 0 { VAULT_ROLE_VAULT_TUSD } else { VAULT_ROLE_VAULT_TGOLD };
    let (expected_vault, _) = Pubkey::find_program_address(
        &[PROTOCOL_VAULT_SEED, &[expected_role]],
        &crate::ID,
    );
    require_keys_eq!(ctx.accounts.vault_token.key(), expected_vault, TrumpdError::InvalidVaultRole);

    let usd_value = usd_value_for(asset, amount, oracle.gold_price_usd_1e6)?;
    require!(usd_value >= MIN_DEPOSIT_USD, TrumpdError::BelowMinimumDeposit);

    let now = Clock::get()?.unix_timestamp;
    cfg.deck_count = cfg.deck_count.checked_add(1).ok_or(TrumpdError::MathOverflow)?;
    let deck_id = cfg.deck_count;

    if owner_decks.owner == Pubkey::default() {
        owner_decks.owner = ctx.accounts.owner.key();
        owner_decks.bump = ctx.bumps.owner_decks;
    }
    let slot_idx = owner_decks.active_count as usize;
    owner_decks.deck_ids[slot_idx] = deck_id;
    owner_decks.active_count += 1;

    // Transfer principal from user to vault PDA
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.user_token.to_account_info(),
                to: ctx.accounts.vault_token.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            },
        ),
        amount,
    )?;

    // Initialize soulbound Token-2022 NonTransferable DeckNFT mint
    let deck_id_bytes = deck_id.to_le_bytes();
    let mint_space = ExtensionType::try_calculate_account_len::<Spl2022Mint>(&[
        ExtensionType::NonTransferable,
    ])
    .map_err(|_| TrumpdError::MathOverflow)?;
    let lamports = Rent::get()?.minimum_balance(mint_space);
    let (_, nft_bump) =
        Pubkey::find_program_address(&[DECK_MINT_SEED, &deck_id_bytes], &crate::ID);
    let nft_seeds: &[&[u8]] = &[DECK_MINT_SEED, &deck_id_bytes, &[nft_bump]];

    create_account(
        CpiContext::new_with_signer(
            ctx.accounts.system_program.key(),
            CreateAccount {
                from: ctx.accounts.owner.to_account_info(),
                to: ctx.accounts.deck_nft_mint.to_account_info(),
            },
            &[nft_seeds],
        ),
        lamports,
        mint_space as u64,
        &ctx.accounts.token_2022_program.key(),
    )?;

    let init_nt_ix = initialize_non_transferable_mint(
        &ctx.accounts.token_2022_program.key(),
        &ctx.accounts.deck_nft_mint.key(),
    )?;
    invoke(
        &init_nt_ix,
        &[ctx.accounts.deck_nft_mint.to_account_info()],
    )?;

    token_2022::initialize_mint2(
        CpiContext::new(
            ctx.accounts.token_2022_program.key(),
            InitializeMint2 {
                mint: ctx.accounts.deck_nft_mint.to_account_info(),
            },
        ),
        0,
        &ctx.accounts.faucet_auth.key(),
        None,
    )?;

    associated_token::create(CpiContext::new(
        ctx.accounts.associated_token_program.key(),
        CreateAta {
            payer: ctx.accounts.owner.to_account_info(),
            associated_token: ctx.accounts.user_nft_ata.to_account_info(),
            authority: ctx.accounts.owner.to_account_info(),
            mint: ctx.accounts.deck_nft_mint.to_account_info(),
            system_program: ctx.accounts.system_program.to_account_info(),
            token_program: ctx.accounts.token_2022_program.to_account_info(),
        },
    ))?;

    let faucet_seeds: &[&[u8]] = &[FAUCET_AUTH_SEED, &[ctx.bumps.faucet_auth]];
    token_2022::mint_to(
        CpiContext::new_with_signer(
            ctx.accounts.token_2022_program.key(),
            MintTo {
                mint: ctx.accounts.deck_nft_mint.to_account_info(),
                to: ctx.accounts.user_nft_ata.to_account_info(),
                authority: ctx.accounts.faucet_auth.to_account_info(),
            },
            &[faucet_seeds],
        ),
        1,
    )?;

    let deck = &mut ctx.accounts.deck;
    deck.deck_id = deck_id;
    deck.owner = ctx.accounts.owner.key();
    deck.nft_mint = ctx.accounts.deck_nft_mint.key();
    deck.tier = tier;
    deck.asset = asset;
    deck.principal = amount;
    deck.deposit_value_usd = usd_value;
    deck.deposited_at = now;
    deck.retired = false;
    deck.escrow_balance = 0;
    deck.locked = 0;
    deck.seeded_total = 0;
    deck.last_cumulative = oracle.cumulative_of(tier, now);
    deck.active_match = 0;
    deck.bump = ctx.bumps.deck;

    emit!(DeckMinted {
        deck_id,
        owner: ctx.accounts.owner.key(),
        tier,
        asset,
        amount,
        usd_value,
    });
    Ok(())
}

pub fn checkpoint_yield_handler(ctx: Context<CheckpointYield>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    accrue_deck_inner(
        &mut ctx.accounts.deck,
        &ctx.accounts.oracle,
        &mut ctx.accounts.escrow_state,
        now,
    )?;
    Ok(())
}

pub fn fund_reserve_handler(ctx: Context<FundReserve>, amount: u64) -> Result<()> {
    require!(amount > 0, TrumpdError::ZeroAmount);
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.funder_tusd.to_account_info(),
                to: ctx.accounts.escrow_tusd.to_account_info(),
                authority: ctx.accounts.funder.to_account_info(),
            },
        ),
        amount,
    )?;
    let es = &mut ctx.accounts.escrow_state;
    es.reserve = es.reserve.checked_add(amount).ok_or(TrumpdError::MathOverflow)?;
    Ok(())
}

pub fn seed_escrow_handler(ctx: Context<SeedEscrow>, amount: u64) -> Result<()> {
    require!(amount > 0, TrumpdError::ZeroAmount);
    let now = Clock::get()?.unix_timestamp;
    let deck = &mut ctx.accounts.deck;
    require!(!deck.retired, TrumpdError::DeckRetired);

    accrue_deck_inner(deck, &ctx.accounts.oracle, &mut ctx.accounts.escrow_state, now)?;
    let es = &mut ctx.accounts.escrow_state;
    require!(amount <= es.reserve, TrumpdError::InsufficientReserve);

    es.reserve -= amount;
    es.total_balances = es.total_balances.checked_add(amount).ok_or(TrumpdError::MathOverflow)?;
    deck.escrow_balance = deck.escrow_balance.checked_add(amount).ok_or(TrumpdError::MathOverflow)?;
    deck.seeded_total = deck.seeded_total.checked_add(amount).ok_or(TrumpdError::MathOverflow)?;

    emit!(EscrowSeeded {
        deck_id: deck.deck_id,
        amount,
    });
    Ok(())
}

#[event]
pub struct DeckMinted {
    pub deck_id: u64,
    pub owner: Pubkey,
    pub tier: u8,
    pub asset: u8,
    pub amount: u64,
    pub usd_value: u64,
}

#[event]
pub struct ReserveShort {
    pub deck_id: u64,
    pub shortfall: u64,
}

#[event]
pub struct EscrowSeeded {
    pub deck_id: u64,
    pub amount: u64,
}

#[derive(Accounts)]
pub struct DepositDeck<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(seeds = [ORACLE_SEED], bump = oracle.bump)]
    pub oracle: Box<Account<'info, RateOracle>>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + OwnerDecks::INIT_SPACE,
        seeds = [OWNER_DECKS_SEED, owner.key().as_ref()],
        bump
    )]
    pub owner_decks: Box<Account<'info, OwnerDecks>>,
    #[account(
        init,
        payer = owner,
        space = 8 + DeckAccount::INIT_SPACE,
        seeds = [DECK_SEED, &(config.deck_count + 1).to_le_bytes()],
        bump
    )]
    pub deck: Box<Account<'info, DeckAccount>>,
    /// CHECK: Newly created Token-2022 NonTransferable mint PDA
    #[account(
        mut,
        seeds = [DECK_MINT_SEED, &(config.deck_count + 1).to_le_bytes()],
        bump
    )]
    pub deck_nft_mint: UncheckedAccount<'info>,
    /// CHECK: Associated token account for soulbound DeckNFT created via CPI
    #[account(mut)]
    pub user_nft_ata: UncheckedAccount<'info>,
    /// CHECK: Mint authority PDA for Token-2022 DeckNFT
    #[account(seeds = [FAUCET_AUTH_SEED], bump)]
    pub faucet_auth: UncheckedAccount<'info>,
    pub deposit_mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = deposit_mint, token::authority = owner)]
    pub user_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = deposit_mint)]
    pub vault_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub token_2022_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CheckpointYield<'info> {
    #[account(mut, seeds = [DECK_SEED, &deck.deck_id.to_le_bytes()], bump = deck.bump)]
    pub deck: Account<'info, DeckAccount>,
    #[account(seeds = [ORACLE_SEED], bump = oracle.bump)]
    pub oracle: Account<'info, RateOracle>,
    #[account(mut, seeds = [ESCROW_STATE_SEED], bump = escrow_state.bump)]
    pub escrow_state: Account<'info, YieldEscrowState>,
}

#[derive(Accounts)]
pub struct FundReserve<'info> {
    #[account(mut)]
    pub funder: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, ProtocolConfig>,
    #[account(mut, seeds = [ESCROW_STATE_SEED], bump = escrow_state.bump)]
    pub escrow_state: Account<'info, YieldEscrowState>,
    #[account(mut, token::mint = config.tusd_mint, token::authority = funder)]
    pub funder_tusd: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_ESCROW_TUSD]],
        bump,
        token::mint = config.tusd_mint
    )]
    pub escrow_tusd: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct SeedEscrow<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Account<'info, ProtocolConfig>,
    #[account(seeds = [ORACLE_SEED], bump = oracle.bump)]
    pub oracle: Account<'info, RateOracle>,
    #[account(mut, seeds = [ESCROW_STATE_SEED], bump = escrow_state.bump)]
    pub escrow_state: Account<'info, YieldEscrowState>,
    #[account(mut, seeds = [DECK_SEED, &deck.deck_id.to_le_bytes()], bump = deck.bump)]
    pub deck: Account<'info, DeckAccount>,
}

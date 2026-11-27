use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;
use trumpd_engine::BattleState;

use crate::constants::SESSION_KEYS_PROGRAM_ID;
use crate::errors::TrumpdError;

#[account]
#[derive(InitSpace)]
pub struct ProtocolConfig {
    pub authority: Pubkey,
    pub tusd_mint: Pubkey,
    pub tgold_mint: Pubkey,
    pub lp_mint: Pubkey,
    pub deck_count: u64,
    pub match_count: u64,
    pub prize_pool: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct RateOracle {
    pub keeper: Pubkey,
    pub keeper_has_written: bool,
    pub mainnet_slot: u64,
    pub last_update: i64,
    pub gold_price_usd_1e6: u64,
    pub rates_bps: [u16; 3],
    pub cumulative: [u128; 3],
    pub cumulative_at: i64,
    pub bump: u8,
}

impl RateOracle {
    pub fn cumulative_of(&self, tier: u8, now: i64) -> u128 {
        let elapsed = (now.saturating_sub(self.cumulative_at)) as u128;
        let idx = tier as usize;
        self.cumulative[idx].saturating_add(u128::from(self.rates_bps[idx]) * elapsed)
    }
}

#[account]
#[derive(InitSpace)]
pub struct YieldEscrowState {
    pub reserve: u64,
    pub total_balances: u64,
    pub total_locked: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct LiquidityPool {
    pub tusd_vault: Pubkey,
    pub tgold_vault: Pubkey,
    pub lp_mint: Pubkey,
    pub reserve_tusd: u64,
    pub reserve_tgold: u64,
    pub total_lp: u64,
    pub initialized: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ClaimState {
    pub last_claim: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct OwnerDecks {
    pub owner: Pubkey,
    pub active_count: u8,
    pub deck_ids: [u64; 5],
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct DeckAccount {
    pub deck_id: u64,
    pub owner: Pubkey,
    pub nft_mint: Pubkey,
    pub tier: u8,
    pub asset: u8,
    pub principal: u64,
    pub deposit_value_usd: u64,
    pub deposited_at: i64,
    pub retired: bool,
    pub escrow_balance: u64,
    pub locked: u64,
    pub seeded_total: u64,
    pub last_cumulative: u128,
    pub active_match: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct PlayerProfile {
    pub owner: Pubkey,
    pub rating: u32,
    pub matches_played: u64,
    pub wins: u64,
    pub draws: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct MatchSecret {
    pub match_id: u64,
    pub authority: Pubkey,
    pub player_b: Pubkey,
    pub commit_a: [u8; 32],
    pub commit_b: [u8; 32],
    pub salt_a: [u8; 32],
    pub salt_b: [u8; 32],
    pub revealed_a: bool,
    pub revealed_b: bool,
    pub sealed: bool,
    pub bump: u8,
}

pub mod match_status {
    pub const OPEN: u8 = 0;
    pub const ACCEPTED: u8 = 1;
    pub const VRF_PENDING: u8 = 2;
    pub const CRANKING: u8 = 3;
    pub const BATTLE_COMPLETE: u8 = 4;
    pub const SETTLED: u8 = 5;
    pub const EXPIRED: u8 = 6;
    pub const RECLAIMED: u8 = 7;
}

#[account]
#[derive(InitSpace)]
pub struct MatchAccount {
    pub match_id: u64,
    pub deck_a: u64,
    pub deck_b: u64,
    pub tier_a: u8,
    pub tier_b: u8,
    pub player_a: Pubkey,
    pub player_b: Pubkey,
    pub expected_opponent: Pubkey,
    pub stake_a: u64,
    pub stake_b: u64,
    pub seed: [u8; 32],
    pub status: u8,
    pub created_at: i64,
    pub accepted_at: i64,
    pub winner_side: u8,
    pub winner: Pubkey,
    pub rounds: u8,
    pub hp_share_a: u16,
    pub hp_share_b: u16,
    pub crank_task_id: i64,
    pub crank_active: bool,
    pub vrf_requested: bool,
    pub delegated_to_er: bool,
    pub battle: BattleState,
    pub bump: u8,
}

/// Validates either direct wallet signature or an unexpired, program-bound SessionTokenV2 (`KeyspM2ss...`).
pub fn verify_player_or_session<'info>(
    signer: &Signer<'info>,
    expected_player: Pubkey,
    session_token: Option<&AccountInfo<'info>>,
    now: i64,
) -> Result<()> {
    if signer.key() == expected_player {
        return Ok(());
    }
    let token_ai = session_token.ok_or(TrumpdError::Unauthorized)?;
    require_keys_eq!(*token_ai.owner, SESSION_KEYS_PROGRAM_ID, TrumpdError::InvalidSession);

    let (expected_pda, _) = Pubkey::find_program_address(
        &[
            b"session_token_v2",
            crate::ID.as_ref(),
            signer.key().as_ref(),
            expected_player.as_ref(),
        ],
        &SESSION_KEYS_PROGRAM_ID,
    );
    require_keys_eq!(token_ai.key(), expected_pda, TrumpdError::InvalidSession);

    let data = token_ai.try_borrow_data()?;
    require!(data.len() >= 144, TrumpdError::InvalidSession);

    let expected_disc = hashv(&[b"account:SessionTokenV2".as_slice()]).to_bytes();
    require!(data[..8] == expected_disc[..8], TrumpdError::InvalidSession);

    let authority = Pubkey::new_from_array(data[8..40].try_into().unwrap());
    let target_program = Pubkey::new_from_array(data[40..72].try_into().unwrap());
    let session_signer = Pubkey::new_from_array(data[72..104].try_into().unwrap());
    let valid_until = i64::from_le_bytes(data[136..144].try_into().unwrap());

    require_keys_eq!(authority, expected_player, TrumpdError::InvalidSession);
    require_keys_eq!(session_signer, signer.key(), TrumpdError::InvalidSession);
    require_keys_eq!(target_program, crate::ID, TrumpdError::InvalidSession);
    require!(now < valid_until, TrumpdError::SessionExpired);
    Ok(())
}

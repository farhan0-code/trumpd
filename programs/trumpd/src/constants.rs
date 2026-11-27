use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const ORACLE_SEED: &[u8] = b"oracle";
pub const ESCROW_STATE_SEED: &[u8] = b"escrow_state";
pub const POOL_SEED: &[u8] = b"pool";

pub const VAULT_AUTH_SEED: &[u8] = b"vault_auth";
pub const ESCROW_AUTH_SEED: &[u8] = b"escrow_auth";
pub const ROUTER_AUTH_SEED: &[u8] = b"router_auth";
pub const ARENA_AUTH_SEED: &[u8] = b"arena_auth";
pub const POOL_AUTH_SEED: &[u8] = b"pool_auth";
pub const FAUCET_AUTH_SEED: &[u8] = b"faucet_auth";

pub const PROTOCOL_VAULT_SEED: &[u8] = b"p_vault";
pub const CLAIM_SEED: &[u8] = b"claim";
pub const DECK_SEED: &[u8] = b"deck";
pub const DECK_MINT_SEED: &[u8] = b"deck_nft";
pub const OWNER_DECKS_SEED: &[u8] = b"owner_decks";
pub const PLAYER_SEED: &[u8] = b"player";
pub const MATCH_SEED: &[u8] = b"match";
pub const SECRET_SEED: &[u8] = b"secret";

// Protocol SPL Vault Roles (used with PROTOCOL_VAULT_SEED)
pub const VAULT_ROLE_VAULT_TUSD: u8 = 0;
pub const VAULT_ROLE_VAULT_TGOLD: u8 = 1;
pub const VAULT_ROLE_ESCROW_TUSD: u8 = 2;
pub const VAULT_ROLE_ROUTER_TUSD: u8 = 3;
pub const VAULT_ROLE_ROUTER_TGOLD: u8 = 4;
pub const VAULT_ROLE_PRIZE_TUSD: u8 = 5;
pub const VAULT_ROLE_POOL_TUSD: u8 = 6;
pub const VAULT_ROLE_POOL_TGOLD: u8 = 7;
pub const VAULT_ROLE_POOL_LP_LOCK: u8 = 8;

pub const TUSD_DECIMALS: u8 = 6;
pub const TGOLD_DECIMALS: u8 = 9;
pub const TLP_DECIMALS: u8 = 9;

pub const ONE_TGOLD: u128 = 1_000_000_000;
pub const TUSD_DRIP: u64 = 1_000 * 1_000_000;
pub const TGOLD_DRIP: u64 = 500_000_000; // 0.5 tGOLD
pub const DRIP_COOLDOWN: i64 = 86_400;

pub const MAX_BPS: u16 = 5_000;
pub const STEP_BPS: u16 = 200;
pub const STALE_AFTER: i64 = 86_400;
pub const YEAR_BPS: u128 = 10_000u128 * 365 * 86_400;

pub const MIN_DEPOSIT_USD: u64 = 10_000_000; // 10 tUSD
pub const MAX_ACTIVE_DECKS: u8 = 5;

pub const CHALLENGE_TTL: i64 = 3_600;
pub const RECLAIM_TIMEOUT_SECS: i64 = 600;
pub const MIN_LIQUIDITY: u64 = 1_000;
pub const FEE_BPS: u128 = 30;

// Ephemeral Permission rent buffer (4 members fits inside 250_000 lamports on TEE)
pub const MAX_PERMISSION_MEMBERS: usize = 4;
pub const EPHEMERAL_RENT_BUFFER: u64 = 250_000;

// MagicBlock 1.1.1 Crank Program ID & Session Keys Program ID
pub const CRANK_PROGRAM_ID: Pubkey = pubkey!("Crank11111111111111111111111111111111111111");
pub const SESSION_KEYS_PROGRAM_ID: Pubkey = pubkey!("KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");

pub fn crank_signer_pda(authority: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"crank-executor", authority.as_ref()], &CRANK_PROGRAM_ID).0
}

use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::constants::*;
use crate::errors::TrumpdError;
use crate::state::{LiquidityPool, ProtocolConfig, RateOracle, YieldEscrowState};

pub fn init_protocol_handler(
    ctx: Context<InitProtocol>,
    keeper: Pubkey,
    rates: [u16; 3],
    gold_price_usd_1e6: u64,
) -> Result<()> {
    require!(gold_price_usd_1e6 > 0, TrumpdError::InvalidGoldPrice);
    let now = Clock::get()?.unix_timestamp;

    let cfg = &mut ctx.accounts.config;
    cfg.authority = ctx.accounts.authority.key();
    cfg.tusd_mint = ctx.accounts.tusd_mint.key();
    cfg.tgold_mint = ctx.accounts.tgold_mint.key();
    cfg.lp_mint = ctx.accounts.lp_mint.key();
    cfg.deck_count = 0;
    cfg.match_count = 0;
    cfg.prize_pool = 0;
    cfg.bump = ctx.bumps.config;

    let oracle = &mut ctx.accounts.oracle;
    oracle.keeper = keeper;
    oracle.keeper_has_written = false;
    oracle.mainnet_slot = 0;
    oracle.last_update = now;
    oracle.gold_price_usd_1e6 = gold_price_usd_1e6;
    oracle.rates_bps = [
        rates[0].min(MAX_BPS),
        rates[1].min(MAX_BPS),
        rates[2].min(MAX_BPS),
    ];
    oracle.cumulative = [0; 3];
    oracle.cumulative_at = now;
    oracle.bump = ctx.bumps.oracle;

    let escrow = &mut ctx.accounts.escrow_state;
    escrow.reserve = 0;
    escrow.total_balances = 0;
    escrow.total_locked = 0;
    escrow.bump = ctx.bumps.escrow_state;

    let pool = &mut ctx.accounts.pool;
    pool.tusd_vault = Pubkey::default();
    pool.tgold_vault = Pubkey::default();
    pool.lp_mint = ctx.accounts.lp_mint.key();
    pool.reserve_tusd = 0;
    pool.reserve_tgold = 0;
    pool.total_lp = 0;
    pool.initialized = false;
    pool.bump = ctx.bumps.pool;

    Ok(())
}

pub fn init_protocol_vault_handler(ctx: Context<InitProtocolVault>, role: u8) -> Result<()> {
    let mint_key = ctx.accounts.mint.key();
    let cfg = &ctx.accounts.config;
    let pool = &mut ctx.accounts.pool;
    let auth_key = ctx.accounts.vault_authority.key();

    let (expected_mint, expected_auth_seed): (Pubkey, &[u8]) = match role {
        VAULT_ROLE_VAULT_TUSD => (cfg.tusd_mint, VAULT_AUTH_SEED),
        VAULT_ROLE_VAULT_TGOLD => (cfg.tgold_mint, VAULT_AUTH_SEED),
        VAULT_ROLE_ESCROW_TUSD => (cfg.tusd_mint, ESCROW_AUTH_SEED),
        VAULT_ROLE_ROUTER_TUSD => (cfg.tusd_mint, ROUTER_AUTH_SEED),
        VAULT_ROLE_ROUTER_TGOLD => (cfg.tgold_mint, ROUTER_AUTH_SEED),
        VAULT_ROLE_PRIZE_TUSD => (cfg.tusd_mint, ARENA_AUTH_SEED),
        VAULT_ROLE_POOL_TUSD => {
            pool.tusd_vault = ctx.accounts.vault_account.key();
            (cfg.tusd_mint, POOL_AUTH_SEED)
        }
        VAULT_ROLE_POOL_TGOLD => {
            pool.tgold_vault = ctx.accounts.vault_account.key();
            (cfg.tgold_mint, POOL_AUTH_SEED)
        }
        VAULT_ROLE_POOL_LP_LOCK => (cfg.lp_mint, POOL_AUTH_SEED),
        _ => return err!(TrumpdError::InvalidVaultRole),
    };

    require_keys_eq!(mint_key, expected_mint, TrumpdError::InvalidAsset);
    let (expected_auth, _) = Pubkey::find_program_address(&[expected_auth_seed], &crate::ID);
    require_keys_eq!(auth_key, expected_auth, TrumpdError::Unauthorized);

    Ok(())
}

#[derive(Accounts)]
pub struct InitProtocol<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + ProtocolConfig::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(
        init,
        payer = authority,
        space = 8 + RateOracle::INIT_SPACE,
        seeds = [ORACLE_SEED],
        bump
    )]
    pub oracle: Box<Account<'info, RateOracle>>,
    #[account(
        init,
        payer = authority,
        space = 8 + YieldEscrowState::INIT_SPACE,
        seeds = [ESCROW_STATE_SEED],
        bump
    )]
    pub escrow_state: Box<Account<'info, YieldEscrowState>>,
    #[account(
        init,
        payer = authority,
        space = 8 + LiquidityPool::INIT_SPACE,
        seeds = [POOL_SEED],
        bump
    )]
    pub pool: Box<Account<'info, LiquidityPool>>,
    /// CHECK: PDA mint authority for tUSD and tGOLD faucets & protocol seeding
    #[account(seeds = [FAUCET_AUTH_SEED], bump)]
    pub faucet_auth: UncheckedAccount<'info>,
    /// CHECK: PDA mint authority for LP tokens
    #[account(seeds = [POOL_AUTH_SEED], bump)]
    pub pool_auth: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        mint::decimals = TUSD_DECIMALS,
        mint::authority = faucet_auth,
        seeds = [b"mint_tusd"],
        bump
    )]
    pub tusd_mint: Box<Account<'info, Mint>>,
    #[account(
        init,
        payer = authority,
        mint::decimals = TGOLD_DECIMALS,
        mint::authority = faucet_auth,
        seeds = [b"mint_tgold"],
        bump
    )]
    pub tgold_mint: Box<Account<'info, Mint>>,
    #[account(
        init,
        payer = authority,
        mint::decimals = TLP_DECIMALS,
        mint::authority = pool_auth,
        seeds = [b"mint_tlp"],
        bump
    )]
    pub lp_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
#[instruction(role: u8)]
pub struct InitProtocolVault<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Box<Account<'info, LiquidityPool>>,
    pub mint: Account<'info, Mint>,
    /// CHECK: Role-validated authority PDA
    pub vault_authority: UncheckedAccount<'info>,
    #[account(
        init,
        payer = authority,
        seeds = [PROTOCOL_VAULT_SEED, &[role]],
        bump,
        token::mint = mint,
        token::authority = vault_authority
    )]
    pub vault_account: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

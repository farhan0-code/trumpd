use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount, Transfer};

use crate::constants::*;
use crate::errors::TrumpdError;
use crate::state::{LiquidityPool, ProtocolConfig};

fn isqrt_u128(n: u128) -> u64 {
    if n == 0 {
        return 0;
    }
    let mut x = n;
    let mut y = x.div_ceil(2);
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    u64::try_from(x).unwrap_or(u64::MAX)
}

pub fn add_liquidity_handler(
    ctx: Context<PoolLiquidity>,
    tusd_desired: u64,
    gold_desired: u64,
    tusd_min: u64,
    gold_min: u64,
) -> Result<()> {
    require!(tusd_desired > 0 && gold_desired > 0, TrumpdError::ZeroAmount);
    let pool = &mut ctx.accounts.pool;
    let pool_seeds: &[&[u8]] = &[POOL_AUTH_SEED, &[ctx.bumps.pool_auth]];

    let (tusd_in, gold_in, shares) = if !pool.initialized || pool.total_lp == 0 {
        let product = u128::from(tusd_desired)
            .checked_mul(u128::from(gold_desired))
            .ok_or(TrumpdError::MathOverflow)?;
        let root = isqrt_u128(product);
        require!(root > MIN_LIQUIDITY, TrumpdError::SlippageExceeded);
        let minted = root - MIN_LIQUIDITY;

        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                MintTo {
                    mint: ctx.accounts.lp_mint.to_account_info(),
                    to: ctx.accounts.pool_lp_lock.to_account_info(),
                    authority: ctx.accounts.pool_auth.to_account_info(),
                },
                &[pool_seeds],
            ),
            MIN_LIQUIDITY,
        )?;

        pool.initialized = true;
        pool.total_lp = root;
        (tusd_desired, gold_desired, minted)
    } else {
        let rt = u128::from(pool.reserve_tusd);
        let rg = u128::from(pool.reserve_tgold);
        let td = u128::from(tusd_desired);
        let gd = u128::from(gold_desired);

        let gold_optimal = (td.checked_mul(rg).ok_or(TrumpdError::MathOverflow)?) / rt;
        let (tin, gin) = if gold_optimal <= gd {
            (tusd_desired, u64::try_from(gold_optimal).map_err(|_| TrumpdError::MathOverflow)?)
        } else {
            let tusd_opt = (gd.checked_mul(rt).ok_or(TrumpdError::MathOverflow)?) / rg;
            (u64::try_from(tusd_opt).map_err(|_| TrumpdError::MathOverflow)?, gold_desired)
        };

        let supply = u128::from(pool.total_lp);
        let s1 = (u128::from(tin) * supply) / rt;
        let s2 = (u128::from(gin) * supply) / rg;
        let minted = u64::try_from(s1.min(s2)).map_err(|_| TrumpdError::MathOverflow)?;
        pool.total_lp = pool.total_lp.checked_add(minted).ok_or(TrumpdError::MathOverflow)?;
        (tin, gin, minted)
    };

    require!(tusd_in >= tusd_min && gold_in >= gold_min, TrumpdError::SlippageExceeded);
    require!(shares > 0, TrumpdError::SlippageExceeded);

    pool.reserve_tusd = pool.reserve_tusd.checked_add(tusd_in).ok_or(TrumpdError::MathOverflow)?;
    pool.reserve_tgold = pool.reserve_tgold.checked_add(gold_in).ok_or(TrumpdError::MathOverflow)?;

    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.user_tusd.to_account_info(),
                to: ctx.accounts.pool_tusd.to_account_info(),
                authority: ctx.accounts.user.to_account_info(),
            },
        ),
        tusd_in,
    )?;
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.user_tgold.to_account_info(),
                to: ctx.accounts.pool_tgold.to_account_info(),
                authority: ctx.accounts.user.to_account_info(),
            },
        ),
        gold_in,
    )?;
    token::mint_to(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            MintTo {
                mint: ctx.accounts.lp_mint.to_account_info(),
                to: ctx.accounts.user_lp.to_account_info(),
                authority: ctx.accounts.pool_auth.to_account_info(),
            },
            &[pool_seeds],
        ),
        shares,
    )?;

    emit!(LiquidityAdded {
        provider: ctx.accounts.user.key(),
        tusd_in,
        gold_in,
        shares,
    });
    Ok(())
}

pub fn remove_liquidity_handler(
    ctx: Context<PoolLiquidity>,
    shares: u64,
    tusd_min: u64,
    gold_min: u64,
) -> Result<()> {
    require!(shares > 0, TrumpdError::ZeroAmount);
    let pool = &mut ctx.accounts.pool;
    require!(pool.total_lp > shares, TrumpdError::SlippageExceeded);

    let supply = u128::from(pool.total_lp);
    let tusd_out = u64::try_from((u128::from(shares) * u128::from(pool.reserve_tusd)) / supply)
        .map_err(|_| TrumpdError::MathOverflow)?;
    let gold_out = u64::try_from((u128::from(shares) * u128::from(pool.reserve_tgold)) / supply)
        .map_err(|_| TrumpdError::MathOverflow)?;

    require!(tusd_out >= tusd_min && gold_out >= gold_min, TrumpdError::SlippageExceeded);

    pool.total_lp -= shares;
    pool.reserve_tusd -= tusd_out;
    pool.reserve_tgold -= gold_out;

    token::burn(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Burn {
                mint: ctx.accounts.lp_mint.to_account_info(),
                from: ctx.accounts.user_lp.to_account_info(),
                authority: ctx.accounts.user.to_account_info(),
            },
        ),
        shares,
    )?;

    let pool_seeds: &[&[u8]] = &[POOL_AUTH_SEED, &[ctx.bumps.pool_auth]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.pool_tusd.to_account_info(),
                to: ctx.accounts.user_tusd.to_account_info(),
                authority: ctx.accounts.pool_auth.to_account_info(),
            },
            &[pool_seeds],
        ),
        tusd_out,
    )?;
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.pool_tgold.to_account_info(),
                to: ctx.accounts.user_tgold.to_account_info(),
                authority: ctx.accounts.pool_auth.to_account_info(),
            },
            &[pool_seeds],
        ),
        gold_out,
    )?;

    emit!(LiquidityRemoved {
        provider: ctx.accounts.user.key(),
        tusd_out,
        gold_out,
        shares,
    });
    Ok(())
}

pub fn swap_handler(
    ctx: Context<PoolSwap>,
    asset_in: u8,
    amount_in: u64,
    min_out: u64,
) -> Result<()> {
    require!(asset_in < 2, TrumpdError::InvalidAsset);
    require!(amount_in > 0, TrumpdError::ZeroAmount);
    let pool = &mut ctx.accounts.pool;
    require!(pool.reserve_tusd > 0 && pool.reserve_tgold > 0, TrumpdError::SlippageExceeded);

    let (res_in, res_out) = if asset_in == 0 {
        (u128::from(pool.reserve_tusd), u128::from(pool.reserve_tgold))
    } else {
        (u128::from(pool.reserve_tgold), u128::from(pool.reserve_tusd))
    };

    let amount_in_with_fee = u128::from(amount_in) * (10_000 - FEE_BPS);
    let numerator = amount_in_with_fee
        .checked_mul(res_out)
        .ok_or(TrumpdError::MathOverflow)?;
    let denominator = res_in * 10_000 + amount_in_with_fee;
    let amount_out = u64::try_from(numerator / denominator).map_err(|_| TrumpdError::MathOverflow)?;

    require!(amount_out > 0 && amount_out >= min_out, TrumpdError::SlippageExceeded);

    let pool_seeds: &[&[u8]] = &[POOL_AUTH_SEED, &[ctx.bumps.pool_auth]];
    if asset_in == 0 {
        pool.reserve_tusd = pool.reserve_tusd.checked_add(amount_in).ok_or(TrumpdError::MathOverflow)?;
        pool.reserve_tgold -= amount_out;
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.user_tusd.to_account_info(),
                    to: ctx.accounts.pool_tusd.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount_in,
        )?;
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.pool_tgold.to_account_info(),
                    to: ctx.accounts.user_tgold.to_account_info(),
                    authority: ctx.accounts.pool_auth.to_account_info(),
                },
                &[pool_seeds],
            ),
            amount_out,
        )?;
    } else {
        pool.reserve_tgold = pool.reserve_tgold.checked_add(amount_in).ok_or(TrumpdError::MathOverflow)?;
        pool.reserve_tusd -= amount_out;
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.user_tgold.to_account_info(),
                    to: ctx.accounts.pool_tgold.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount_in,
        )?;
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.pool_tusd.to_account_info(),
                    to: ctx.accounts.user_tusd.to_account_info(),
                    authority: ctx.accounts.pool_auth.to_account_info(),
                },
                &[pool_seeds],
            ),
            amount_out,
        )?;
    }

    emit!(Swapped {
        trader: ctx.accounts.user.key(),
        asset_in,
        amount_in,
        amount_out,
    });
    Ok(())
}

#[event]
pub struct LiquidityAdded {
    pub provider: Pubkey,
    pub tusd_in: u64,
    pub gold_in: u64,
    pub shares: u64,
}

#[event]
pub struct LiquidityRemoved {
    pub provider: Pubkey,
    pub tusd_out: u64,
    pub gold_out: u64,
    pub shares: u64,
}

#[event]
pub struct Swapped {
    pub trader: Pubkey,
    pub asset_in: u8,
    pub amount_in: u64,
    pub amount_out: u64,
}

#[derive(Accounts)]
pub struct PoolLiquidity<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Box<Account<'info, LiquidityPool>>,
    /// CHECK: Pool PDA signer
    #[account(seeds = [POOL_AUTH_SEED], bump)]
    pub pool_auth: UncheckedAccount<'info>,
    #[account(mut, address = config.lp_mint)]
    pub lp_mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_POOL_TUSD]], bump)]
    pub pool_tusd: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_POOL_TGOLD]], bump)]
    pub pool_tgold: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_POOL_LP_LOCK]], bump)]
    pub pool_lp_lock: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.tusd_mint, token::authority = user)]
    pub user_tusd: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.tgold_mint, token::authority = user)]
    pub user_tgold: Box<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = lp_mint,
        associated_token::authority = user
    )]
    pub user_lp: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PoolSwap<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Box<Account<'info, LiquidityPool>>,
    /// CHECK: Pool PDA signer
    #[account(seeds = [POOL_AUTH_SEED], bump)]
    pub pool_auth: UncheckedAccount<'info>,
    #[account(mut, seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_POOL_TUSD]], bump)]
    pub pool_tusd: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_POOL_TGOLD]], bump)]
    pub pool_tgold: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.tusd_mint, token::authority = user)]
    pub user_tusd: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.tgold_mint, token::authority = user)]
    pub user_tgold: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

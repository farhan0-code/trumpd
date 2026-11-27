use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount};

use crate::constants::*;
use crate::errors::TrumpdError;
use crate::state::{ClaimState, ProtocolConfig};

pub fn faucet_drip_handler(ctx: Context<FaucetDrip>, asset: u8) -> Result<()> {
    require!(asset < 2, TrumpdError::InvalidAsset);
    let now = Clock::get()?.unix_timestamp;
    let claim = &mut ctx.accounts.claim_state;
    if claim.last_claim > 0 {
        require!(
            now >= claim.last_claim.saturating_add(DRIP_COOLDOWN),
            TrumpdError::CooldownActive
        );
    }
    claim.last_claim = now;
    claim.bump = ctx.bumps.claim_state;

    let amount = if asset == 0 { TUSD_DRIP } else { TGOLD_DRIP };
    let expected_mint = if asset == 0 {
        ctx.accounts.config.tusd_mint
    } else {
        ctx.accounts.config.tgold_mint
    };
    require_keys_eq!(ctx.accounts.mint.key(), expected_mint, TrumpdError::InvalidAsset);

    let seeds: &[&[u8]] = &[FAUCET_AUTH_SEED, &[ctx.bumps.faucet_auth]];
    token::mint_to(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            MintTo {
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.user_ata.to_account_info(),
                authority: ctx.accounts.faucet_auth.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )?;

    Ok(())
}

/// Admin devnet bootstrap helper for reserve / router / pool initial mints.
pub fn admin_mint_handler(ctx: Context<AdminMint>, amount: u64) -> Result<()> {
    require!(amount > 0, TrumpdError::ZeroAmount);
    let seeds: &[&[u8]] = &[FAUCET_AUTH_SEED, &[ctx.bumps.faucet_auth]];
    token::mint_to(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            MintTo {
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.destination.to_account_info(),
                authority: ctx.accounts.faucet_auth.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )?;
    Ok(())
}

#[derive(Accounts)]
pub struct FaucetDrip<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(mut)]
    pub mint: Account<'info, Mint>,
    /// CHECK: Faucet PDA mint authority
    #[account(seeds = [FAUCET_AUTH_SEED], bump)]
    pub faucet_auth: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + ClaimState::INIT_SPACE,
        seeds = [CLAIM_SEED, user.key().as_ref(), mint.key().as_ref()],
        bump
    )]
    pub claim_state: Box<Account<'info, ClaimState>>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = mint,
        associated_token::authority = user
    )]
    pub user_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminMint<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(
        mut,
        constraint = mint.key() == config.tusd_mint || mint.key() == config.tgold_mint @ TrumpdError::InvalidAsset
    )]
    pub mint: Account<'info, Mint>,
    /// CHECK: Faucet PDA mint authority
    #[account(seeds = [FAUCET_AUTH_SEED], bump)]
    pub faucet_auth: UncheckedAccount<'info>,
    #[account(mut, token::mint = mint)]
    pub destination: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

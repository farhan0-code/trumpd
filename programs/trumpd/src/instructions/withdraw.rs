use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use anchor_spl::token_2022::{self, Burn, Token2022};

use crate::constants::*;
use crate::errors::TrumpdError;
use crate::instructions::vault::accrue_deck_inner;
use crate::state::{DeckAccount, OwnerDecks, ProtocolConfig, RateOracle, YieldEscrowState};

pub fn withdraw_deck_handler(
    ctx: Context<WithdrawDeck>,
    exit_asset: u8,
    min_out: u64,
) -> Result<()> {
    require!(exit_asset < 2, TrumpdError::InvalidAsset);

    let now = Clock::get()?.unix_timestamp;
    let cfg = &ctx.accounts.config;
    let oracle = &ctx.accounts.oracle;
    let es = &mut ctx.accounts.escrow_state;
    let deck = &mut ctx.accounts.deck;

    require!(!deck.retired, TrumpdError::DeckRetired);
    require!(deck.locked == 0 && deck.active_match == 0, TrumpdError::DeckLockedOrActive);

    accrue_deck_inner(deck, oracle, es, now)?;
    let escrow_tusd = deck.escrow_balance;
    let principal = deck.principal;
    let price = u128::from(oracle.gold_price_usd_1e6);

    let (principal_out, escrow_out) = if exit_asset == 0 {
        let p_out = if deck.asset == 0 {
            principal
        } else {
            u64::try_from(
                u128::from(principal)
                    .checked_mul(price)
                    .ok_or(TrumpdError::MathOverflow)?
                    / ONE_TGOLD,
            )
            .map_err(|_| TrumpdError::MathOverflow)?
        };
        (p_out, escrow_tusd)
    } else {
        let p_out = if deck.asset == 1 {
            principal
        } else {
            u64::try_from(
                u128::from(principal)
                    .checked_mul(ONE_TGOLD)
                    .ok_or(TrumpdError::MathOverflow)?
                    / price,
            )
            .map_err(|_| TrumpdError::MathOverflow)?
        };
        let e_out = u64::try_from(
            u128::from(escrow_tusd)
                .checked_mul(ONE_TGOLD)
                .ok_or(TrumpdError::MathOverflow)?
                / price,
        )
        .map_err(|_| TrumpdError::MathOverflow)?;
        (p_out, e_out)
    };

    let total_out = principal_out
        .checked_add(escrow_out)
        .ok_or(TrumpdError::MathOverflow)?;
    require!(total_out >= min_out, TrumpdError::SlippageExceeded);

    let expected_src_role = if deck.asset == 0 {
        VAULT_ROLE_VAULT_TUSD
    } else {
        VAULT_ROLE_VAULT_TGOLD
    };
    let (expected_vault_src, _) = Pubkey::find_program_address(
        &[PROTOCOL_VAULT_SEED, &[expected_src_role]],
        &crate::ID,
    );
    require_keys_eq!(ctx.accounts.vault_src.key(), expected_vault_src, TrumpdError::InvalidVaultRole);

    let router_principal_dest = if deck.asset == 0 {
        ctx.accounts.router_tusd.to_account_info()
    } else {
        ctx.accounts.router_tgold.to_account_info()
    };

    let expected_exit_mint = if exit_asset == 0 { cfg.tusd_mint } else { cfg.tgold_mint };
    require_keys_eq!(ctx.accounts.exit_mint.key(), expected_exit_mint, TrumpdError::InvalidAsset);

    // Verify user_nft_ata matches canonical Token-2022 ATA for deck NFT mint & owner
    let expected_nft_ata = anchor_spl::associated_token::get_associated_token_address_with_program_id(
        &ctx.accounts.owner.key(),
        &deck.nft_mint,
        &ctx.accounts.token_2022_program.key(),
    );
    require_keys_eq!(ctx.accounts.user_nft_ata.key(), expected_nft_ata, TrumpdError::Unauthorized);

    // 1. Move principal from Vault -> Router
    if principal > 0 {
        let vault_seeds: &[&[u8]] = &[VAULT_AUTH_SEED, &[ctx.bumps.vault_auth]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault_src.to_account_info(),
                    to: router_principal_dest,
                    authority: ctx.accounts.vault_auth.to_account_info(),
                },
                &[vault_seeds],
            ),
            principal,
        )?;
    }

    // 2. Drain accrued + won yield from Escrow -> Router tUSD
    if escrow_tusd > 0 {
        es.total_balances -= escrow_tusd;
        deck.escrow_balance = 0;
        let escrow_seeds: &[&[u8]] = &[ESCROW_AUTH_SEED, &[ctx.bumps.escrow_auth]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.escrow_tusd.to_account_info(),
                    to: ctx.accounts.router_tusd.to_account_info(),
                    authority: ctx.accounts.escrow_auth.to_account_info(),
                },
                &[escrow_seeds],
            ),
            escrow_tusd,
        )?;
    }

    // 3. Pay total_out from Router exit asset vault -> Owner ATA
    let router_src_bal = if exit_asset == 0 {
        ctx.accounts.router_tusd.to_account_info()
    } else {
        ctx.accounts.router_tgold.to_account_info()
    };
    let router_seeds: &[&[u8]] = &[ROUTER_AUTH_SEED, &[ctx.bumps.router_auth]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: router_src_bal,
                to: ctx.accounts.user_exit_ata.to_account_info(),
                authority: ctx.accounts.router_auth.to_account_info(),
            },
            &[router_seeds],
        ),
        total_out,
    )?;

    // 4. Burn soulbound DeckNFT & retire deck state
    token_2022::burn(
        CpiContext::new(
            ctx.accounts.token_2022_program.key(),
            Burn {
                mint: ctx.accounts.deck_nft_mint.to_account_info(),
                from: ctx.accounts.user_nft_ata.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            },
        ),
        1,
    )?;

    deck.principal = 0;
    deck.retired = true;

    let owner_decks = &mut ctx.accounts.owner_decks;
    let count = owner_decks.active_count as usize;
    for i in 0..count {
        if owner_decks.deck_ids[i] == deck.deck_id {
            owner_decks.deck_ids[i] = owner_decks.deck_ids[count - 1];
            owner_decks.deck_ids[count - 1] = 0;
            owner_decks.active_count -= 1;
            break;
        }
    }

    emit!(DeckWithdrawn {
        deck_id: deck.deck_id,
        owner: ctx.accounts.owner.key(),
        exit_asset,
        principal_out,
        escrow_out,
    });
    Ok(())
}

#[event]
pub struct DeckWithdrawn {
    pub deck_id: u64,
    pub owner: Pubkey,
    pub exit_asset: u8,
    pub principal_out: u64,
    pub escrow_out: u64,
}

#[derive(Accounts)]
pub struct WithdrawDeck<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, ProtocolConfig>>,
    #[account(seeds = [ORACLE_SEED], bump = oracle.bump)]
    pub oracle: Box<Account<'info, RateOracle>>,
    #[account(mut, seeds = [ESCROW_STATE_SEED], bump = escrow_state.bump)]
    pub escrow_state: Box<Account<'info, YieldEscrowState>>,
    #[account(mut, seeds = [OWNER_DECKS_SEED, owner.key().as_ref()], bump = owner_decks.bump, has_one = owner)]
    pub owner_decks: Box<Account<'info, OwnerDecks>>,
    #[account(mut, seeds = [DECK_SEED, &deck.deck_id.to_le_bytes()], bump = deck.bump, has_one = owner)]
    pub deck: Box<Account<'info, DeckAccount>>,
    /// CHECK: Vault PDA signer
    #[account(seeds = [VAULT_AUTH_SEED], bump)]
    pub vault_auth: UncheckedAccount<'info>,
    /// CHECK: Escrow PDA signer
    #[account(seeds = [ESCROW_AUTH_SEED], bump)]
    pub escrow_auth: UncheckedAccount<'info>,
    /// CHECK: Router PDA signer
    #[account(seeds = [ROUTER_AUTH_SEED], bump)]
    pub router_auth: UncheckedAccount<'info>,
    #[account(mut)]
    pub vault_src: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_ESCROW_TUSD]],
        bump,
        token::mint = config.tusd_mint
    )]
    pub escrow_tusd: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_ROUTER_TUSD]],
        bump,
        token::mint = config.tusd_mint
    )]
    pub router_tusd: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        seeds = [PROTOCOL_VAULT_SEED, &[VAULT_ROLE_ROUTER_TGOLD]],
        bump,
        token::mint = config.tgold_mint
    )]
    pub router_tgold: Box<Account<'info, TokenAccount>>,
    pub exit_mint: Box<Account<'info, Mint>>,
    #[account(
        init_if_needed,
        payer = owner,
        associated_token::mint = exit_mint,
        associated_token::authority = owner
    )]
    pub user_exit_ata: Box<Account<'info, TokenAccount>>,
    /// CHECK: Token-2022 DeckNFT mint
    #[account(mut, address = deck.nft_mint)]
    pub deck_nft_mint: UncheckedAccount<'info>,
    /// CHECK: Owner's Token-2022 DeckNFT ATA
    #[account(mut)]
    pub user_nft_ata: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub token_2022_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

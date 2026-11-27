use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::TrumpdError;
use crate::state::{ProtocolConfig, RateOracle};

fn clamp_next_rate(current: u16, incoming: u16, keeper_has_written: bool) -> u16 {
    let target = incoming.min(MAX_BPS);
    if !keeper_has_written {
        return target;
    }
    if target > current.saturating_add(STEP_BPS) {
        return current.saturating_add(STEP_BPS);
    }
    if current > STEP_BPS && target < current - STEP_BPS {
        return current - STEP_BPS;
    }
    target
}

pub fn set_keeper_handler(ctx: Context<SetKeeper>, new_keeper: Pubkey) -> Result<()> {
    ctx.accounts.oracle.keeper = new_keeper;
    Ok(())
}

pub fn set_rates_handler(
    ctx: Context<SetRates>,
    guardian_bps: u16,
    balanced_bps: u16,
    degen_bps: u16,
    mainnet_slot: u64,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let oracle = &mut ctx.accounts.oracle;
    let elapsed = (now.saturating_sub(oracle.cumulative_at)) as u128;
    let incoming = [guardian_bps, balanced_bps, degen_bps];
    let has_written = oracle.keeper_has_written;

    for i in 0..3 {
        oracle.cumulative[i] = oracle.cumulative[i]
            .saturating_add(u128::from(oracle.rates_bps[i]) * elapsed);
        oracle.rates_bps[i] = clamp_next_rate(oracle.rates_bps[i], incoming[i], has_written);
    }
    oracle.cumulative_at = now;
    oracle.keeper_has_written = true;
    oracle.last_update = now;
    oracle.mainnet_slot = mainnet_slot;

    emit!(RatesUpdated {
        guardian_bps: oracle.rates_bps[0],
        balanced_bps: oracle.rates_bps[1],
        degen_bps: oracle.rates_bps[2],
        mainnet_slot,
    });
    Ok(())
}

pub fn set_gold_price_handler(ctx: Context<SetRates>, usd_per_gold_1e6: u64) -> Result<()> {
    require!(usd_per_gold_1e6 > 0, TrumpdError::InvalidGoldPrice);
    ctx.accounts.oracle.gold_price_usd_1e6 = usd_per_gold_1e6;
    Ok(())
}

#[event]
pub struct RatesUpdated {
    pub guardian_bps: u16,
    pub balanced_bps: u16,
    pub degen_bps: u16,
    pub mainnet_slot: u64,
}

#[derive(Accounts)]
pub struct SetKeeper<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Account<'info, ProtocolConfig>,
    #[account(mut, seeds = [ORACLE_SEED], bump = oracle.bump)]
    pub oracle: Account<'info, RateOracle>,
}

#[derive(Accounts)]
pub struct SetRates<'info> {
    pub keeper: Signer<'info>,
    #[account(mut, seeds = [ORACLE_SEED], bump = oracle.bump, has_one = keeper @ TrumpdError::Unauthorized)]
    pub oracle: Account<'info, RateOracle>,
}

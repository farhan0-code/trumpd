use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::ephemeral;

pub mod constants;
pub mod errors;
pub mod instructions;
pub mod state;

use instructions::*;

declare_id!("AbjKEpNS369UgcipakpVZVTSkLyL4NLMFVWYzhbcfPFz");

#[ephemeral]
#[program]
pub mod trumpd {
    use super::*;

    pub fn init_protocol(
        ctx: Context<InitProtocol>,
        keeper: Pubkey,
        rates: [u16; 3],
        gold_price_usd_1e6: u64,
    ) -> Result<()> {
        initialize::init_protocol_handler(ctx, keeper, rates, gold_price_usd_1e6)
    }

    pub fn init_protocol_vault(ctx: Context<InitProtocolVault>, role: u8) -> Result<()> {
        initialize::init_protocol_vault_handler(ctx, role)
    }

    pub fn faucet_drip(ctx: Context<FaucetDrip>, asset: u8) -> Result<()> {
        faucet::faucet_drip_handler(ctx, asset)
    }

    pub fn admin_mint(ctx: Context<AdminMint>, amount: u64) -> Result<()> {
        faucet::admin_mint_handler(ctx, amount)
    }

    pub fn set_keeper(ctx: Context<SetKeeper>, new_keeper: Pubkey) -> Result<()> {
        oracle::set_keeper_handler(ctx, new_keeper)
    }

    pub fn set_rates(
        ctx: Context<SetRates>,
        guardian_bps: u16,
        balanced_bps: u16,
        degen_bps: u16,
        mainnet_slot: u64,
    ) -> Result<()> {
        oracle::set_rates_handler(ctx, guardian_bps, balanced_bps, degen_bps, mainnet_slot)
    }

    pub fn set_gold_price(ctx: Context<SetRates>, usd_per_gold_1e6: u64) -> Result<()> {
        oracle::set_gold_price_handler(ctx, usd_per_gold_1e6)
    }

    pub fn deposit_deck(
        ctx: Context<DepositDeck>,
        tier: u8,
        asset: u8,
        amount: u64,
    ) -> Result<()> {
        vault::deposit_deck_handler(ctx, tier, asset, amount)
    }

    pub fn checkpoint_yield(ctx: Context<CheckpointYield>) -> Result<()> {
        vault::checkpoint_yield_handler(ctx)
    }

    pub fn fund_reserve(ctx: Context<FundReserve>, amount: u64) -> Result<()> {
        vault::fund_reserve_handler(ctx, amount)
    }

    pub fn seed_escrow(ctx: Context<SeedEscrow>, amount: u64) -> Result<()> {
        vault::seed_escrow_handler(ctx, amount)
    }

    pub fn withdraw_deck(
        ctx: Context<WithdrawDeck>,
        exit_asset: u8,
        min_out: u64,
    ) -> Result<()> {
        withdraw::withdraw_deck_handler(ctx, exit_asset, min_out)
    }

    pub fn add_liquidity(
        ctx: Context<PoolLiquidity>,
        tusd_desired: u64,
        gold_desired: u64,
        tusd_min: u64,
        gold_min: u64,
    ) -> Result<()> {
        pool::add_liquidity_handler(ctx, tusd_desired, gold_desired, tusd_min, gold_min)
    }

    pub fn remove_liquidity(
        ctx: Context<PoolLiquidity>,
        shares: u64,
        tusd_min: u64,
        gold_min: u64,
    ) -> Result<()> {
        pool::remove_liquidity_handler(ctx, shares, tusd_min, gold_min)
    }

    pub fn swap(
        ctx: Context<PoolSwap>,
        asset_in: u8,
        amount_in: u64,
        min_out: u64,
    ) -> Result<()> {
        pool::swap_handler(ctx, asset_in, amount_in, min_out)
    }

    pub fn create_challenge(
        ctx: Context<CreateChallenge>,
        expected_opponent: Pubkey,
        commit_a: [u8; 32],
    ) -> Result<()> {
        arena::create_challenge_handler(ctx, expected_opponent, commit_a)
    }

    pub fn accept_challenge(ctx: Context<AcceptChallenge>, commit_b: [u8; 32]) -> Result<()> {
        arena::accept_challenge_handler(ctx, commit_b)
    }

    pub fn expire_challenge(ctx: Context<ExpireChallenge>) -> Result<()> {
        arena::expire_challenge_handler(ctx)
    }

    pub fn settle_match(ctx: Context<SettleMatch>) -> Result<()> {
        arena::settle_match_handler(ctx)
    }

    pub fn reclaim_stuck_match(ctx: Context<ReclaimStuckMatch>) -> Result<()> {
        arena::reclaim_stuck_match_handler(ctx)
    }

    pub fn delegate_match(ctx: Context<DelegateMatch>, match_id: u64) -> Result<()> {
        er::delegate_match_handler(ctx, match_id)
    }

    pub fn seal_match(ctx: Context<SealMatch>) -> Result<()> {
        er::seal_match_handler(ctx)
    }

    pub fn reveal_secret(ctx: Context<RevealSecret>, side: u8, salt: [u8; 32]) -> Result<()> {
        er::reveal_secret_handler(ctx, side, salt)
    }

    pub fn request_battle_vrf(ctx: Context<RequestBattleVrf>, client_seed: [u8; 32]) -> Result<()> {
        er::request_battle_vrf_handler(ctx, client_seed)
    }

    pub fn callback_resolve_battle(
        ctx: Context<CallbackResolveBattle>,
        randomness: [u8; 32],
    ) -> Result<()> {
        er::callback_resolve_battle_handler(ctx, randomness)
    }

    pub fn start_battle_crank(ctx: Context<StartBattleCrank>) -> Result<()> {
        er::start_battle_crank_handler(ctx)
    }

    pub fn crank_tick(ctx: Context<CrankTick>) -> Result<()> {
        er::crank_tick_handler(ctx)
    }

    pub fn step_battle_manual(ctx: Context<StepBattleManual>, max_steps: u8) -> Result<()> {
        er::step_battle_manual_handler(ctx, max_steps)
    }

    pub fn finalize_and_undelegate(ctx: Context<FinalizeAndUndelegate>) -> Result<()> {
        er::finalize_and_undelegate_handler(ctx)
    }
}

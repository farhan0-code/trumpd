use anchor_lang::prelude::*;
use anchor_lang::InstructionData;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use ephemeral_rollups_sdk::access_control::instructions::{
    CloseEphemeralPermissionCpi, CreateEphemeralPermissionCpi,
};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, Member, PERMISSION_SEED,
};
use ephemeral_rollups_sdk::anchor::{commit, delegate, vrf, vrf_callback};
use ephemeral_rollups_sdk::consts::{
    EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID,
};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::{FoldableIntentBuilder, MagicIntentBundleBuilder};
use ephemeral_rollups_sdk::vrf::{
    self,
    consts::program_identity_pubkey,
    instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
    types::SerializableAccountMeta,
};
use solana_sha256_hasher::hashv;
use magicblock_magic_program_api::args::ScheduleTaskArgs;
use magicblock_magic_program_api::instruction::MagicBlockInstruction;
use trumpd_engine::BattleState;

use crate::constants::*;
use crate::errors::TrumpdError;
use crate::instruction;
use crate::state::{match_status, verify_player_or_session, MatchAccount, MatchSecret};

const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);
const SCOPED_VRF_IDENTITY: Pubkey =
    Pubkey::new_from_array(vrf::consts::scoped_vrf_identity_const(&crate::ID).0);

pub fn delegate_match_handler(ctx: Context<DelegateMatch>, match_id: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let validator = ctx.accounts.validator.as_ref().map(|v| v.key());
    let match_id_bytes = match_id.to_le_bytes();

    // Check status, verify player/session authority, and mark delegated before cloning to TEE
    if ctx.accounts.match_account.owner == &crate::ID {
        let mut m = MatchAccount::try_deserialize(
            &mut &ctx.accounts.match_account.data.borrow()[..],
        )?;
        require!(m.match_id == match_id, TrumpdError::InvalidMatchPhase);
        require!(m.status == match_status::ACCEPTED, TrumpdError::InvalidMatchPhase);
        let st = ctx.accounts.session_token.as_deref();
        if verify_player_or_session(&ctx.accounts.payer, m.player_a, st, now).is_err() {
            verify_player_or_session(&ctx.accounts.payer, m.player_b, st, now)?;
        }
        m.delegated_to_er = true;
        {
            let mut dst = ctx.accounts.match_account.try_borrow_mut_data()?;
            m.try_serialize(&mut &mut dst[..])?;
        }
        ctx.accounts.delegate_match_account(
            &ctx.accounts.payer,
            &[MATCH_SEED, &match_id_bytes],
            DelegateConfig {
                validator,
                ..Default::default()
            },
        )?;
    }

    if ctx.accounts.match_secret.owner == &crate::ID {
        ctx.accounts.delegate_match_secret(
            &ctx.accounts.payer,
            &[SECRET_SEED, &match_id_bytes],
            DelegateConfig {
                validator,
                ..Default::default()
            },
        )?;
    }

    Ok(())
}

/// Runs inside MagicBlock TEE (PER): seals `MatchSecret` with `CreateEphemeralPermissionCpi`
/// so commitments/salts remain confidential inside Intel TDX until settlement.
pub fn seal_match_handler(ctx: Context<SealMatch>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let m = &ctx.accounts.match_account;
    require!(m.status == match_status::ACCEPTED, TrumpdError::InvalidMatchPhase);

    let signer_key = ctx.accounts.signer.key();
    if signer_key != m.player_a && signer_key != m.player_b {
        // Accept session token for either player A or B
        let st = ctx.accounts.session_token.as_deref();
        if verify_player_or_session(&ctx.accounts.signer, m.player_a, st, now).is_err() {
            verify_player_or_session(&ctx.accounts.signer, m.player_b, st, now)?;
        }
    }

    if ctx.accounts.permission.owner == &PERMISSION_PROGRAM_ID
        && !ctx.accounts.permission.data_is_empty()
    {
        ctx.accounts.match_secret.sealed = true;
        return Ok(());
    }

    let match_id_bytes = m.match_id.to_le_bytes();
    let signer_seeds: &[&[u8]] = &[SECRET_SEED, &match_id_bytes, &[ctx.accounts.match_secret.bump]];

    CreateEphemeralPermissionCpi {
        payer: ctx.accounts.match_secret.to_account_info(),
        permissioned_account: ctx.accounts.match_secret.to_account_info(),
        permission: ctx.accounts.permission.to_account_info(),
        vault: ctx.accounts.ephemeral_vault.to_account_info(),
        magic_program: ctx.accounts.magic_program.to_account_info(),
        permission_program: ctx.accounts.permission_program.to_account_info(),
        args: EphemeralMembersArgs {
            is_private: true,
            members: Vec::<Member>::new(),
        },
    }
    .invoke_signed(&[signer_seeds])?;

    ctx.accounts.match_secret.sealed = true;
    Ok(())
}

/// Confidentially reveals a player's 32-byte salt inside TEE against their L1 SHA-256 commitment.
pub fn reveal_secret_handler(
    ctx: Context<RevealSecret>,
    side: u8,
    salt: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let m = &ctx.accounts.match_account;
    require!(m.status == match_status::ACCEPTED, TrumpdError::InvalidMatchPhase);

    let expected_player = if side == 0 {
        m.player_a
    } else if side == 1 {
        m.player_b
    } else {
        return err!(TrumpdError::Unauthorized);
    };

    verify_player_or_session(
        &ctx.accounts.signer,
        expected_player,
        ctx.accounts.session_token.as_deref(),
        now,
    )?;

    let sec = &mut ctx.accounts.match_secret;
    let commit = if side == 0 { sec.commit_a } else { sec.commit_b };
    if commit != [0u8; 32] {
        let digest = hashv(&[&salt[..]]).to_bytes();
        require!(digest == commit, TrumpdError::CommitmentMismatch);
    }

    if side == 0 {
        sec.salt_a = salt;
        sec.revealed_a = true;
    } else {
        sec.salt_b = salt;
        sec.revealed_b = true;
    }
    Ok(())
}

/// Requests verifiable randomness via MagicBlock VRF Ephemeral Queue inside TEE.
pub fn request_battle_vrf_handler(
    ctx: Context<RequestBattleVrf>,
    client_seed: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let m = &mut ctx.accounts.match_account;
    let sec = &ctx.accounts.match_secret;

    require!(m.status == match_status::ACCEPTED && !m.vrf_requested, TrumpdError::InvalidMatchPhase);
    require!(sec.sealed && sec.revealed_a && sec.revealed_b, TrumpdError::SecretsNotReady);

    let st = ctx.accounts.session_token.as_deref();
    if verify_player_or_session(&ctx.accounts.payer, m.player_a, st, now).is_err() {
        verify_player_or_session(&ctx.accounts.payer, m.player_b, st, now)?;
    }

    m.vrf_requested = true;
    m.status = match_status::VRF_PENDING;

    let params = RequestRandomnessParams {
        payer: ctx.accounts.payer.key(),
        oracle_queue: ctx.accounts.oracle_queue.key(),
        callback_program_id: crate::ID,
        callback_discriminator: instruction::CallbackResolveBattle::DISCRIMINATOR.to_vec(),
        caller_seed: client_seed,
        accounts_metas: Some(vec![
            SerializableAccountMeta {
                pubkey: m.key(),
                is_signer: false,
                is_writable: true,
            },
            SerializableAccountMeta {
                pubkey: sec.key(),
                is_signer: false,
                is_writable: false,
            },
        ]),
        ..Default::default()
    };
    let ix = create_request_randomness_ix_const(params, PROGRAM_IDENTITY);
    ctx.accounts
        .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;

    Ok(())
}

/// Scoped VRF callback running on TEE: combines VRF entropy + private salts -> initializes BattleState.
pub fn callback_resolve_battle_handler(
    ctx: Context<CallbackResolveBattle>,
    randomness: [u8; 32],
) -> Result<()> {
    let m = &mut ctx.accounts.match_account;
    let sec = &ctx.accounts.match_secret;
    require!(m.status == match_status::VRF_PENDING && m.vrf_requested, TrumpdError::InvalidMatchPhase);

    let match_id_bytes = m.match_id.to_le_bytes();
    let final_seed = hashv(&[&randomness[..], &sec.salt_a[..], &sec.salt_b[..], &match_id_bytes[..]]).to_bytes();

    m.seed = final_seed;
    m.battle = BattleState::new(final_seed, m.tier_a, m.tier_b);
    m.vrf_requested = false;
    m.status = match_status::CRANKING;

    emit!(BattleSeedReady {
        match_id: m.match_id,
        seed: final_seed,
    });
    Ok(())
}

/// Schedules MagicBlock 1.1.1 autonomous Crank on TEE (`ScheduleTask`) to execute rounds cleanly.
pub fn start_battle_crank_handler(ctx: Context<StartBattleCrank>) -> Result<()> {
    let m = &mut ctx.accounts.match_account;
    require!(m.status == match_status::CRANKING && !m.crank_active, TrumpdError::InvalidMatchPhase);

    let match_id = m.match_id;
    let task_id = (match_id as i64)
        .wrapping_mul(1_000_003)
        .wrapping_add(7);
    m.crank_task_id = task_id;
    m.crank_active = true;

    let match_key = m.key();
    let crank_signer = crank_signer_pda(&match_key);
    require_keys_eq!(ctx.accounts.crank_signer.key(), crank_signer, TrumpdError::InvalidCrankSigner);

    let tick_ix = Instruction {
        program_id: crate::ID,
        accounts: vec![
            AccountMeta::new(match_key, false),
            AccountMeta::new_readonly(crank_signer, true),
        ],
        data: instruction::CrankTick {}.data(),
    };
    let schedule = MagicBlockInstruction::ScheduleTask(ScheduleTaskArgs {
        task_id,
        execution_interval_millis: 150,
        iterations: 500,
        instructions: vec![tick_ix],
    });
    let sched_ix = Instruction::new_with_bytes(
        ctx.accounts.magic_program.key(),
        &bincode::serialize(&schedule).map_err(|_| TrumpdError::MathOverflow)?,
        vec![
            AccountMeta::new(match_key, true),
            AccountMeta::new(match_key, false),
            AccountMeta::new_readonly(crank_signer, false),
        ],
    );

    let match_id_bytes = match_id.to_le_bytes();
    let bump = [m.bump];
    m.exit(&crate::ID)?;

    invoke_signed(
        &sched_ix,
        &[
            ctx.accounts.match_account.to_account_info(),
            ctx.accounts.crank_signer.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        ],
        &[&[MATCH_SEED, &match_id_bytes, &bump]],
    )?;

    Ok(())
}

/// Autonomous Crank round step: authenticated ONLY by `crank_signer_pda(&match_account.key())`.
pub fn crank_tick_handler(ctx: Context<CrankTick>) -> Result<()> {
    let m = &mut ctx.accounts.match_account;
    require_keys_eq!(
        ctx.accounts.crank_signer.key(),
        crank_signer_pda(&m.key()),
        TrumpdError::InvalidCrankSigner
    );
    if m.status == match_status::BATTLE_COMPLETE {
        return Ok(());
    }
    require!(m.status == match_status::CRANKING, TrumpdError::InvalidMatchPhase);

    if m.battle.step_round(None) {
        let out = m.battle.outcome();
        m.winner_side = out.winner_side;
        m.rounds = out.rounds;
        m.hp_share_a = out.hp_share_a;
        m.hp_share_b = out.hp_share_b;
        m.winner = match out.winner_side {
            0 => m.player_a,
            1 => m.player_b,
            _ => Pubkey::default(),
        };
        m.status = match_status::BATTLE_COMPLETE;
        m.crank_active = false;
    }
    Ok(())
}

/// Player/session manual step helper (runs remaining deterministic `step_round` calls inside TEE).
pub fn step_battle_manual_handler(ctx: Context<StepBattleManual>, max_steps: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let m = &mut ctx.accounts.match_account;
    if m.status == match_status::BATTLE_COMPLETE {
        return Ok(());
    }
    require!(m.status == match_status::CRANKING, TrumpdError::InvalidMatchPhase);

    let st = ctx.accounts.session_token.as_deref();
    if verify_player_or_session(&ctx.accounts.signer, m.player_a, st, now).is_err() {
        verify_player_or_session(&ctx.accounts.signer, m.player_b, st, now)?;
    }

    let steps = max_steps.max(1).min(15);
    for _ in 0..steps {
        if m.battle.step_round(None) {
            let out = m.battle.outcome();
            m.winner_side = out.winner_side;
            m.rounds = out.rounds;
            m.hp_share_a = out.hp_share_a;
            m.hp_share_b = out.hp_share_b;
            m.winner = match out.winner_side {
                0 => m.player_a,
                1 => m.player_b,
                _ => Pubkey::default(),
            };
            m.status = match_status::BATTLE_COMPLETE;
            m.crank_active = false;
            break;
        }
    }
    Ok(())
}

/// Cancels any active Scheduled Crank, closes the TEE EphemeralPermission, and commits + undelegates
/// both `MatchAccount` & `MatchSecret` cleanly back to Solana Base Layer (L1).
pub fn finalize_and_undelegate_handler(ctx: Context<FinalizeAndUndelegate>) -> Result<()> {
    let m = &mut ctx.accounts.match_account;
    require!(m.status == match_status::BATTLE_COMPLETE, TrumpdError::BattleNotDone);

    let match_id_bytes = m.match_id.to_le_bytes();
    let task_id = m.crank_task_id;
    let match_bump = [m.bump];

    if task_id != 0 {
        m.crank_task_id = 0;
        m.crank_active = false;
        let cancel_ix = Instruction::new_with_bytes(
            ctx.accounts.magic_program.key(),
            &bincode::serialize(&MagicBlockInstruction::CancelTask { task_id })
                .map_err(|_| TrumpdError::MathOverflow)?,
            vec![
                AccountMeta::new(m.key(), true),
                AccountMeta::new(m.key(), false),
            ],
        );
        m.exit(&crate::ID)?;
        invoke_signed(
            &cancel_ix,
            &[
                ctx.accounts.match_account.to_account_info(),
                ctx.accounts.magic_program.to_account_info(),
            ],
            &[&[MATCH_SEED, &match_id_bytes, &match_bump]],
        )?;
    } else {
        m.exit(&crate::ID)?;
    }

    if ctx.accounts.match_secret.sealed {
        ctx.accounts.match_secret.sealed = false;
        let sec_bump = [ctx.accounts.match_secret.bump];
        ctx.accounts.match_secret.exit(&crate::ID)?;
        CloseEphemeralPermissionCpi {
            payer: ctx.accounts.match_secret.to_account_info(),
            permissioned_account: ctx.accounts.match_secret.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            authority: ctx.accounts.match_secret.to_account_info(),
            authority_is_signer: false,
        }
        .invoke_signed(&[&[SECRET_SEED, &match_id_bytes, &sec_bump]])?;
    } else {
        ctx.accounts.match_secret.exit(&crate::ID)?;
    }

    MagicIntentBundleBuilder::new(
        ctx.accounts.payer.to_account_info(),
        ctx.accounts.magic_context.to_account_info(),
        ctx.accounts.magic_program.to_account_info(),
    )
    .commit_and_undelegate(&[
        ctx.accounts.match_account.to_account_info(),
        ctx.accounts.match_secret.to_account_info(),
    ])
    .build_and_invoke()?;

    Ok(())
}

#[event]
pub struct BattleSeedReady {
    pub match_id: u64,
    pub seed: [u8; 32],
}

#[delegate]
#[derive(Accounts)]
#[instruction(match_id: u64)]
pub struct DelegateMatch<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: Optional MagicBlock SessionTokenV2 PDA validated in handler
    pub session_token: Option<UncheckedAccount<'info>>,
    /// CHECK: Target Ephemeral Rollup / TEE validator
    pub validator: Option<UncheckedAccount<'info>>,
    /// CHECK: Delegated MatchAccount PDA
    #[account(mut, del, seeds = [MATCH_SEED, &match_id.to_le_bytes()], bump)]
    pub match_account: UncheckedAccount<'info>,
    /// CHECK: Delegated MatchSecret PDA (gated inside TEE by PER)
    #[account(mut, del, seeds = [SECRET_SEED, &match_id.to_le_bytes()], bump)]
    pub match_secret: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SealMatch<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: Optional MagicBlock SessionTokenV2 PDA validated in handler
    pub session_token: Option<UncheckedAccount<'info>>,
    #[account(seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Account<'info, MatchAccount>,
    #[account(mut, seeds = [SECRET_SEED, &match_account.match_id.to_le_bytes()], bump = match_secret.bump)]
    pub match_secret: Account<'info, MatchSecret>,
    /// CHECK: Permission PDA under PERMISSION_PROGRAM_ID
    #[account(
        mut,
        seeds = [PERMISSION_SEED, match_secret.key().as_ref()],
        bump,
        seeds::program = permission_program.key()
    )]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: Permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: Ephemeral vault PDA
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: MagicBlock program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct RevealSecret<'info> {
    pub signer: Signer<'info>,
    /// CHECK: Optional MagicBlock SessionTokenV2 PDA validated in handler
    pub session_token: Option<UncheckedAccount<'info>>,
    #[account(seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Account<'info, MatchAccount>,
    #[account(mut, seeds = [SECRET_SEED, &match_account.match_id.to_le_bytes()], bump = match_secret.bump)]
    pub match_secret: Account<'info, MatchSecret>,
}

#[vrf]
#[derive(Accounts)]
pub struct RequestBattleVrf<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: Optional MagicBlock SessionTokenV2 PDA validated in handler
    pub session_token: Option<UncheckedAccount<'info>>,
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Account<'info, MatchAccount>,
    #[account(seeds = [SECRET_SEED, &match_account.match_id.to_le_bytes()], bump = match_secret.bump)]
    pub match_secret: Account<'info, MatchSecret>,
    /// CHECK: MagicBlock VRF oracle queue (devnet/er/localnet)
    #[account(
        mut,
        constraint =
            oracle_queue.key() == vrf::consts::DEFAULT_QUEUE ||
            oracle_queue.key() == vrf::consts::DEFAULT_EPHEMERAL_QUEUE ||
            oracle_queue.key() == vrf::consts::DEFAULT_TEST_QUEUE ||
            oracle_queue.key() == vrf::consts::DEFAULT_EPHEMERAL_TEST_QUEUE
    )]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackResolveBattle<'info> {
    #[account(address = SCOPED_VRF_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Box<Account<'info, MatchAccount>>,
    #[account(seeds = [SECRET_SEED, &match_account.match_id.to_le_bytes()], bump = match_secret.bump)]
    pub match_secret: Account<'info, MatchSecret>,
}

#[derive(Accounts)]
pub struct StartBattleCrank<'info> {
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Account<'info, MatchAccount>,
    /// CHECK: Derived crank signer PDA under Crank111...
    pub crank_signer: UncheckedAccount<'info>,
    /// CHECK: Magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CrankTick<'info> {
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Account<'info, MatchAccount>,
    pub crank_signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct StepBattleManual<'info> {
    pub signer: Signer<'info>,
    /// CHECK: Optional MagicBlock SessionTokenV2 PDA validated in handler
    pub session_token: Option<UncheckedAccount<'info>>,
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Account<'info, MatchAccount>,
}

#[commit]
#[derive(Accounts)]
pub struct FinalizeAndUndelegate<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [MATCH_SEED, &match_account.match_id.to_le_bytes()], bump = match_account.bump)]
    pub match_account: Account<'info, MatchAccount>,
    #[account(mut, seeds = [SECRET_SEED, &match_account.match_id.to_le_bytes()], bump = match_secret.bump)]
    pub match_secret: Account<'info, MatchSecret>,
    /// CHECK: Permission PDA under PERMISSION_PROGRAM_ID
    #[account(
        mut,
        seeds = [PERMISSION_SEED, match_secret.key().as_ref()],
        bump,
        seeds::program = permission_program.key()
    )]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: Permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: Ephemeral vault PDA
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
}

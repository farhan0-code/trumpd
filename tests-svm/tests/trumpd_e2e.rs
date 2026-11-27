use std::path::PathBuf;

use borsh::{BorshDeserialize, BorshSerialize};
use magicsvm::{MagicSVM, TransactionTarget};
use sha2::{Digest, Sha256};
use solana_address::Address;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_sdk_ids::system_program;
use solana_signer::Signer;
use solana_transaction::Transaction;
use trumpd_engine::{elo::update_pair, simulate, BattleState};

const PROGRAM_ID: Address = Address::from_str_const("AbjKEpNS369UgcipakpVZVTSkLyL4NLMFVWYzhbcfPFz");
const TOKEN_PROGRAM_ID: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022_PROGRAM_ID: Address = Address::from_str_const("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ATA_PROGRAM_ID: Address = Address::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSVAR_RENT_ID: Address = Address::from_str_const("SysvarRent111111111111111111111111111111111");
const SYSVAR_SLOTHASHES_ID: Address = Address::from_str_const("SysvarS1otHashes111111111111111111111111111");

const DELEGATION_PROGRAM_ID: Address = Address::from_str_const("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
const MAGIC_PROGRAM_ID: Address = Address::from_str_const("Magic11111111111111111111111111111111111111");
const MAGIC_CONTEXT_ID: Address = Address::from_str_const("MagicContext1111111111111111111111111111111");
const PERMISSION_PROGRAM_ID: Address = Address::from_str_const("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
const EPHEMERAL_VAULT_ID: Address = Address::from_str_const("MagicVau1t999999999999999999999999999999999");
const VRF_PROGRAM_ID: Address = Address::from_str_const("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const DEFAULT_EPHEMERAL_QUEUE: Address = Address::from_str_const("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
const CRANK_PROGRAM_ID: Address = Address::from_str_const("Crank11111111111111111111111111111111111111");

const CONFIG_SEED: &[u8] = b"config";
const ORACLE_SEED: &[u8] = b"oracle";
const ESCROW_STATE_SEED: &[u8] = b"escrow_state";
const POOL_SEED: &[u8] = b"pool";
const VAULT_AUTH_SEED: &[u8] = b"vault_auth";
const ESCROW_AUTH_SEED: &[u8] = b"escrow_auth";
const ROUTER_AUTH_SEED: &[u8] = b"router_auth";
const ARENA_AUTH_SEED: &[u8] = b"arena_auth";
const POOL_AUTH_SEED: &[u8] = b"pool_auth";
const FAUCET_AUTH_SEED: &[u8] = b"faucet_auth";
const PROTOCOL_VAULT_SEED: &[u8] = b"p_vault";
const CLAIM_SEED: &[u8] = b"claim";
const DECK_SEED: &[u8] = b"deck";
const DECK_MINT_SEED: &[u8] = b"deck_nft";
const OWNER_DECKS_SEED: &[u8] = b"owner_decks";
const PLAYER_SEED: &[u8] = b"player";
const MATCH_SEED: &[u8] = b"match";
const SECRET_SEED: &[u8] = b"secret";

fn disc(name: &str) -> [u8; 8] {
    let mut h = Sha256::new();
    h.update(format!("global:{name}"));
    h.finalize()[..8].try_into().unwrap()
}

fn ix_data<T: BorshSerialize>(name: &str, args: &T) -> Vec<u8> {
    let mut out = Vec::from(disc(name));
    args.serialize(&mut out).unwrap();
    out
}

fn pda(seeds: &[&[u8]], program: &Address) -> Address {
    Address::find_program_address(seeds, program).0
}

fn ata(owner: &Address, mint: &Address, token_prog: &Address) -> Address {
    pda(&[owner.as_ref(), token_prog.as_ref(), mint.as_ref()], &ATA_PROGRAM_ID)
}

fn spl_amount(svm: &MagicSVM, target: TransactionTarget, addr: &Address) -> u64 {
    let acc = svm.get_account_for(target, addr).expect("missing token account");
    u64::from_le_bytes(acc.data[64..72].try_into().unwrap())
}

#[derive(BorshDeserialize, Debug)]
#[allow(dead_code)]
struct ProtocolConfig {
    authority: [u8; 32],
    tusd_mint: [u8; 32],
    tgold_mint: [u8; 32],
    lp_mint: [u8; 32],
    deck_count: u64,
    match_count: u64,
    prize_pool: u64,
    bump: u8,
}

#[derive(BorshDeserialize, Debug)]
#[allow(dead_code)]
struct RateOracle {
    keeper: [u8; 32],
    keeper_has_written: bool,
    mainnet_slot: u64,
    last_update: i64,
    gold_price_usd_1e6: u64,
    rates_bps: [u16; 3],
    cumulative: [u128; 3],
    cumulative_at: i64,
    bump: u8,
}

#[derive(BorshDeserialize, Debug)]
#[allow(dead_code)]
struct YieldEscrowState {
    reserve: u64,
    total_balances: u64,
    total_locked: u64,
    bump: u8,
}

#[derive(BorshDeserialize, Debug)]
#[allow(dead_code)]
struct DeckAccount {
    deck_id: u64,
    owner: [u8; 32],
    nft_mint: [u8; 32],
    tier: u8,
    asset: u8,
    principal: u64,
    deposit_value_usd: u64,
    deposited_at: i64,
    retired: bool,
    escrow_balance: u64,
    locked: u64,
    seeded_total: u64,
    last_cumulative: u128,
    active_match: u64,
    bump: u8,
}

#[derive(BorshDeserialize, Debug)]
#[allow(dead_code)]
struct PlayerProfile {
    owner: [u8; 32],
    rating: u32,
    matches_played: u64,
    wins: u64,
    draws: u64,
    bump: u8,
}

#[derive(BorshDeserialize, Debug)]
#[allow(dead_code)]
struct MatchAccount {
    match_id: u64,
    deck_a: u64,
    deck_b: u64,
    tier_a: u8,
    tier_b: u8,
    player_a: [u8; 32],
    player_b: [u8; 32],
    expected_opponent: [u8; 32],
    stake_a: u64,
    stake_b: u64,
    seed: [u8; 32],
    status: u8,
    created_at: i64,
    accepted_at: i64,
    winner_side: u8,
    winner: [u8; 32],
    rounds: u8,
    hp_share_a: u16,
    hp_share_b: u16,
    crank_task_id: i64,
    crank_active: bool,
    vrf_requested: bool,
    delegated_to_er: bool,
    battle: BattleState,
    bump: u8,
}

fn read_account<T: BorshDeserialize>(svm: &MagicSVM, target: TransactionTarget, addr: &Address) -> T {
    let acc = svm.get_account_for(target, addr).expect("account missing");
    T::try_from_slice(&acc.data[8..]).expect("borsh decode failed")
}

fn send(
    svm: &mut MagicSVM,
    target: TransactionTarget,
    payer: &Keypair,
    signers: &[&Keypair],
    ixs: Vec<Instruction>,
) -> Result<u64, String> {
    let bh = svm.latest_blockhash_for(target);
    let tx = Transaction::new_signed_with_payer(&ixs, Some(&payer.pubkey()), signers, bh);
    let res = svm.send_transaction_to(target, tx);
    svm.expire_blockhash_for(target);
    res.map(|m| m.compute_units_consumed)
        .map_err(|e| format!("{:?} | {:?}", e.err, e.meta.logs))
}

impl SvmExt for MagicSVM {
    fn expire_blockhashFor_compat(&mut self, target: TransactionTarget) {
        self.expire_blockhash_for(target);
    }
}

trait SvmExt {
    fn expire_blockhashFor_compat(&mut self, target: TransactionTarget);
}

fn so_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("target").join("deploy").join("trumpd.so")
}

struct Env {
    svm: MagicSVM,
    admin: Keypair,
    keeper: Keypair,
    config: Address,
    oracle: Address,
    escrow_state: Address,
    pool: Address,
    tusd_mint: Address,
    tgold_mint: Address,
    lp_mint: Address,
    vault_tusd: Address,
    vault_tgold: Address,
    escrow_tusd: Address,
    router_tusd: Address,
    router_tgold: Address,
    prize_tusd: Address,
    pool_tusd: Address,
    pool_tgold: Address,
    pool_lp_lock: Address,
}

fn setup_protocol() -> Env {
    let mut svm = MagicSVM::new();
    svm.add_program_from_file(PROGRAM_ID, so_path()).expect("load trumpd.so");

    let mut clk = svm.get_sysvar::<Clock>();
    clk.unix_timestamp = 1_700_000_000;
    svm.set_sysvar(&clk);

    let admin = Keypair::new();
    let keeper = Keypair::new();
    svm.airdrop(&admin.pubkey(), 20_000_000_000).unwrap();
    svm.airdrop(&keeper.pubkey(), 2_000_000_000).unwrap();

    let config = pda(&[CONFIG_SEED], &PROGRAM_ID);
    let oracle = pda(&[ORACLE_SEED], &PROGRAM_ID);
    let escrow_state = pda(&[ESCROW_STATE_SEED], &PROGRAM_ID);
    let pool = pda(&[POOL_SEED], &PROGRAM_ID);
    let faucet_auth = pda(&[FAUCET_AUTH_SEED], &PROGRAM_ID);
    let pool_auth = pda(&[POOL_AUTH_SEED], &PROGRAM_ID);
    let vault_auth = pda(&[VAULT_AUTH_SEED], &PROGRAM_ID);
    let escrow_auth = pda(&[ESCROW_AUTH_SEED], &PROGRAM_ID);
    let router_auth = pda(&[ROUTER_AUTH_SEED], &PROGRAM_ID);
    let arena_auth = pda(&[ARENA_AUTH_SEED], &PROGRAM_ID);
    let tusd_mint = pda(&[b"mint_tusd"], &PROGRAM_ID);
    let tgold_mint = pda(&[b"mint_tgold"], &PROGRAM_ID);
    let lp_mint = pda(&[b"mint_tlp"], &PROGRAM_ID);

    #[derive(BorshSerialize)]
    struct InitArgs {
        keeper: [u8; 32],
        rates: [u16; 3],
        gold_price_usd_1e6: u64,
    }
    send(
        &mut svm,
        TransactionTarget::Base,
        &admin,
        &[&admin],
        vec![Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(admin.pubkey(), true),
                AccountMeta::new(config, false),
                AccountMeta::new(oracle, false),
                AccountMeta::new(escrow_state, false),
                AccountMeta::new(pool, false),
                AccountMeta::new_readonly(faucet_auth, false),
                AccountMeta::new_readonly(pool_auth, false),
                AccountMeta::new(tusd_mint, false),
                AccountMeta::new(tgold_mint, false),
                AccountMeta::new(lp_mint, false),
                AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
                AccountMeta::new_readonly(system_program::id(), false),
                AccountMeta::new_readonly(SYSVAR_RENT_ID, false),
            ],
            data: ix_data("init_protocol", &InitArgs {
                keeper: keeper.pubkey().to_bytes(),
                rates: [500, 800, 1500],
                gold_price_usd_1e6: 2_650_000_000,
            }),
        }],
    ).expect("init_protocol");

    let roles: [(u8, Address, Address); 9] = [
        (0, tusd_mint, vault_auth),
        (1, tgold_mint, vault_auth),
        (2, tusd_mint, escrow_auth),
        (3, tusd_mint, router_auth),
        (4, tgold_mint, router_auth),
        (5, tusd_mint, arena_auth),
        (6, tusd_mint, pool_auth),
        (7, tgold_mint, pool_auth),
        (8, lp_mint, pool_auth),
    ];
    for (role, mint, auth) in roles {
        let vault_acc = pda(&[PROTOCOL_VAULT_SEED, &[role]], &PROGRAM_ID);
        send(
            &mut svm,
            TransactionTarget::Base,
            &admin,
            &[&admin],
            vec![Instruction {
                program_id: PROGRAM_ID,
                accounts: vec![
                    AccountMeta::new(admin.pubkey(), true),
                    AccountMeta::new_readonly(config, false),
                    AccountMeta::new(pool, false),
                    AccountMeta::new_readonly(mint, false),
                    AccountMeta::new_readonly(auth, false),
                    AccountMeta::new(vault_acc, false),
                    AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
                    AccountMeta::new_readonly(system_program::id(), false),
                ],
                data: ix_data("init_protocol_vault", &role),
            }],
        ).expect("init_protocol_vault");
    }

    Env {
        svm,
        admin,
        keeper,
        config,
        oracle,
        escrow_state,
        pool,
        tusd_mint,
        tgold_mint,
        lp_mint,
        vault_tusd: pda(&[PROTOCOL_VAULT_SEED, &[0]], &PROGRAM_ID),
        vault_tgold: pda(&[PROTOCOL_VAULT_SEED, &[1]], &PROGRAM_ID),
        escrow_tusd: pda(&[PROTOCOL_VAULT_SEED, &[2]], &PROGRAM_ID),
        router_tusd: pda(&[PROTOCOL_VAULT_SEED, &[3]], &PROGRAM_ID),
        router_tgold: pda(&[PROTOCOL_VAULT_SEED, &[4]], &PROGRAM_ID),
        prize_tusd: pda(&[PROTOCOL_VAULT_SEED, &[5]], &PROGRAM_ID),
        pool_tusd: pda(&[PROTOCOL_VAULT_SEED, &[6]], &PROGRAM_ID),
        pool_tgold: pda(&[PROTOCOL_VAULT_SEED, &[7]], &PROGRAM_ID),
        pool_lp_lock: pda(&[PROTOCOL_VAULT_SEED, &[8]], &PROGRAM_ID),
    }
}

fn drip(env: &mut Env, user: &Keypair, asset: u8) -> Result<u64, String> {
    let mint = if asset == 0 { env.tusd_mint } else { env.tgold_mint };
    let claim_state = pda(&[CLAIM_SEED, user.pubkey().as_ref(), mint.as_ref()], &PROGRAM_ID);
    let user_ata = ata(&user.pubkey(), &mint, &TOKEN_PROGRAM_ID);
    let faucet_auth = pda(&[FAUCET_AUTH_SEED], &PROGRAM_ID);
    send(
        &mut env.svm,
        TransactionTarget::Base,
        user,
        &[user],
        vec![Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(user.pubkey(), true),
                AccountMeta::new_readonly(env.config, false),
                AccountMeta::new(mint, false),
                AccountMeta::new_readonly(faucet_auth, false),
                AccountMeta::new(claim_state, false),
                AccountMeta::new(user_ata, false),
                AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
                AccountMeta::new_readonly(ATA_PROGRAM_ID, false),
                AccountMeta::new_readonly(system_program::id(), false),
            ],
            data: ix_data("faucet_drip", &asset),
        }],
    )
}

fn deposit_deck(env: &mut Env, owner: &Keypair, tier: u8, asset: u8, amount: u64) -> Result<u64, String> {
    let cfg: ProtocolConfig = read_account(&env.svm, TransactionTarget::Base, &env.config);
    let next_id = cfg.deck_count + 1;
    let id_bytes = next_id.to_le_bytes();
    let owner_decks = pda(&[OWNER_DECKS_SEED, owner.pubkey().as_ref()], &PROGRAM_ID);
    let deck = pda(&[DECK_SEED, &id_bytes], &PROGRAM_ID);
    let nft_mint = pda(&[DECK_MINT_SEED, &id_bytes], &PROGRAM_ID);
    let user_nft_ata = ata(&owner.pubkey(), &nft_mint, &TOKEN_2022_PROGRAM_ID);
    let faucet_auth = pda(&[FAUCET_AUTH_SEED], &PROGRAM_ID);
    let deposit_mint = if asset == 0 { env.tusd_mint } else { env.tgold_mint };
    let user_token = ata(&owner.pubkey(), &deposit_mint, &TOKEN_PROGRAM_ID);
    let vault_token = if asset == 0 { env.vault_tusd } else { env.vault_tgold };

    #[derive(BorshSerialize)]
    struct Args { tier: u8, asset: u8, amount: u64 }

    send(
        &mut env.svm,
        TransactionTarget::Base,
        owner,
        &[owner],
        vec![Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(owner.pubkey(), true),
                AccountMeta::new(env.config, false),
                AccountMeta::new_readonly(env.oracle, false),
                AccountMeta::new(owner_decks, false),
                AccountMeta::new(deck, false),
                AccountMeta::new(nft_mint, false),
                AccountMeta::new(user_nft_ata, false),
                AccountMeta::new_readonly(faucet_auth, false),
                AccountMeta::new_readonly(deposit_mint, false),
                AccountMeta::new(user_token, false),
                AccountMeta::new(vault_token, false),
                AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
                AccountMeta::new_readonly(TOKEN_2022_PROGRAM_ID, false),
                AccountMeta::new_readonly(ATA_PROGRAM_ID, false),
                AccountMeta::new_readonly(system_program::id(), false),
            ],
            data: ix_data("deposit_deck", &Args { tier, asset, amount }),
        }],
    )?;
    Ok(next_id)
}

fn admin_mint(env: &mut Env, mint: Address, dest: Address, amount: u64) {
    let faucet_auth = pda(&[FAUCET_AUTH_SEED], &PROGRAM_ID);
    send(
        &mut env.svm,
        TransactionTarget::Base,
        &env.admin.insecure_clone(),
        &[&env.admin],
        vec![Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new_readonly(env.admin.pubkey(), true),
                AccountMeta::new_readonly(env.config, false),
                AccountMeta::new(mint, false),
                AccountMeta::new_readonly(faucet_auth, false),
                AccountMeta::new(dest, false),
                AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
            ],
            data: ix_data("admin_mint", &amount),
        }],
    ).expect("admin_mint");
}

#[test]
fn test_faucet_vault_oracle_pool_withdraw() {
    let mut env = setup_protocol();
    let alice = Keypair::new();
    let bob = Keypair::new();
    env.svm.airdrop(&alice.pubkey(), 10_000_000_000).unwrap();
    env.svm.airdrop(&bob.pubkey(), 10_000_000_000).unwrap();

    #[derive(BorshSerialize)]
    struct SetRatesArgs { g: u16, b: u16, d: u16, slot: u64 }
    assert!(send(
        &mut env.svm,
        TransactionTarget::Base,
        &alice,
        &[&alice],
        vec![Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new_readonly(alice.pubkey(), true),
                AccountMeta::new(env.oracle, false),
            ],
            data: ix_data("set_rates", &SetRatesArgs { g: 600, b: 900, d: 1800, slot: 10 }),
        }],
    ).is_err());

    let keeper = env.keeper.pubkey();
    let kp = env.keeper.insecure_clone();
    send(&mut env.svm, TransactionTarget::Base, &kp, &[&kp], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![AccountMeta::new_readonly(keeper, true), AccountMeta::new(env.oracle, false)],
        data: ix_data("set_rates", &SetRatesArgs { g: 1000, b: 2000, d: 9999, slot: 100 }),
    }]).unwrap();
    let o1: RateOracle = read_account(&env.svm, TransactionTarget::Base, &env.oracle);
    assert_eq!(o1.rates_bps, [1000, 2000, 5000]);

    send(&mut env.svm, TransactionTarget::Base, &kp, &[&kp], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![AccountMeta::new_readonly(keeper, true), AccountMeta::new(env.oracle, false)],
        data: ix_data("set_rates", &SetRatesArgs { g: 1500, b: 1200, d: 5000, slot: 101 }),
    }]).unwrap();
    let o2: RateOracle = read_account(&env.svm, TransactionTarget::Base, &env.oracle);
    assert_eq!(o2.rates_bps, [1200, 1800, 5000]);

    drip(&mut env, &alice, 0).expect("tUSD drip");
    drip(&mut env, &alice, 1).expect("tGOLD drip");
    assert_eq!(spl_amount(&env.svm, TransactionTarget::Base, &ata(&alice.pubkey(), &env.tusd_mint, &TOKEN_PROGRAM_ID)), 1_000_000_000);
    assert_eq!(spl_amount(&env.svm, TransactionTarget::Base, &ata(&alice.pubkey(), &env.tgold_mint, &TOKEN_PROGRAM_ID)), 500_000_000);
    assert!(drip(&mut env, &alice, 0).is_err());

    assert!(deposit_deck(&mut env, &alice, 0, 0, 9_999_999).is_err());
    let deck1 = deposit_deck(&mut env, &alice, 0, 0, 100_000_000).expect("deposit 100 tUSD");
    let deck2 = deposit_deck(&mut env, &alice, 2, 1, 100_000_000).expect("deposit 0.1 tGOLD = $265");
    assert_eq!(deck1, 1);
    assert_eq!(deck2, 2);

    // NonTransferable Token-2022 DeckNFT check
    let d1: DeckAccount = read_account(&env.svm, TransactionTarget::Base, &pda(&[DECK_SEED, &1u64.to_le_bytes()], &PROGRAM_ID));
    let nft_mint = Address::new_from_array(d1.nft_mint);
    let alice_nft_ata = ata(&alice.pubkey(), &nft_mint, &TOKEN_2022_PROGRAM_ID);
    let bob_nft_ata = ata(&bob.pubkey(), &nft_mint, &TOKEN_2022_PROGRAM_ID);
    let mut xfer_data = vec![12u8];
    xfer_data.extend_from_slice(&1u64.to_le_bytes());
    xfer_data.push(0);
    assert!(send(
        &mut env.svm,
        TransactionTarget::Base,
        &alice,
        &[&alice, &bob],
        vec![
            Instruction {
                program_id: ATA_PROGRAM_ID,
                accounts: vec![
                    AccountMeta::new(bob.pubkey(), true),
                    AccountMeta::new(bob_nft_ata, false),
                    AccountMeta::new_readonly(bob.pubkey(), false),
                    AccountMeta::new_readonly(nft_mint, false),
                    AccountMeta::new_readonly(system_program::id(), false),
                    AccountMeta::new_readonly(TOKEN_2022_PROGRAM_ID, false),
                ],
                data: vec![0],
            },
            Instruction {
                program_id: TOKEN_2022_PROGRAM_ID,
                accounts: vec![
                    AccountMeta::new(alice_nft_ata, false),
                    AccountMeta::new_readonly(nft_mint, false),
                    AccountMeta::new(bob_nft_ata, false),
                    AccountMeta::new_readonly(alice.pubkey(), true),
                ],
                data: xfer_data,
            },
        ],
    ).is_err());

    let admin_kp = env.admin.insecure_clone();
    let tm = env.tusd_mint;
    let gm = env.tgold_mint;
    let admin_tusd = ata(&admin_kp.pubkey(), &tm, &TOKEN_PROGRAM_ID);
    drip(&mut env, &admin_kp, 0).unwrap();
    admin_mint(&mut env, tm, admin_tusd, 1_000_000_000_000);
    send(&mut env.svm, TransactionTarget::Base, &env.admin.insecure_clone(), &[&env.admin], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(env.admin.pubkey(), true),
            AccountMeta::new_readonly(env.config, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(admin_tusd, false),
            AccountMeta::new(env.escrow_tusd, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
        ],
        data: ix_data("fund_reserve", &500_000_000_000u64),
    }]).unwrap();

    let mut clk = env.svm.get_sysvar::<Clock>();
    clk.unix_timestamp += 30 * 86_400;
    env.svm.set_sysvar(&clk);
    let d1_pda = pda(&[DECK_SEED, &1u64.to_le_bytes()], &PROGRAM_ID);
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(d1_pda, false),
            AccountMeta::new_readonly(env.oracle, false),
            AccountMeta::new(env.escrow_state, false),
        ],
        data: Vec::from(disc("checkpoint_yield")),
    }]).unwrap();
    let d1_after: DeckAccount = read_account(&env.svm, TransactionTarget::Base, &d1_pda);
    assert_eq!(d1_after.escrow_balance, 986_301);

    let (rt, rg) = (env.router_tusd, env.router_tgold);
    admin_mint(&mut env, tm, rt, 1_000_000_000_000);
    admin_mint(&mut env, gm, rg, 1_000_000_000_000);
    let owner_decks = pda(&[OWNER_DECKS_SEED, alice.pubkey().as_ref()], &PROGRAM_ID);
    let vault_auth = pda(&[VAULT_AUTH_SEED], &PROGRAM_ID);
    let escrow_auth = pda(&[ESCROW_AUTH_SEED], &PROGRAM_ID);
    let router_auth = pda(&[ROUTER_AUTH_SEED], &PROGRAM_ID);
    let alice_tgold = ata(&alice.pubkey(), &env.tgold_mint, &TOKEN_PROGRAM_ID);
    #[derive(BorshSerialize)]
    struct WithdrawArgs { exit_asset: u8, min_out: u64 }
    let w_accts = vec![
        AccountMeta::new(alice.pubkey(), true),
        AccountMeta::new_readonly(env.config, false),
        AccountMeta::new_readonly(env.oracle, false),
        AccountMeta::new(env.escrow_state, false),
        AccountMeta::new(owner_decks, false),
        AccountMeta::new(d1_pda, false),
        AccountMeta::new_readonly(vault_auth, false),
        AccountMeta::new_readonly(escrow_auth, false),
        AccountMeta::new_readonly(router_auth, false),
        AccountMeta::new(env.vault_tusd, false),
        AccountMeta::new(env.escrow_tusd, false),
        AccountMeta::new(env.router_tusd, false),
        AccountMeta::new(env.router_tgold, false),
        AccountMeta::new_readonly(env.tgold_mint, false),
        AccountMeta::new(alice_tgold, false),
        AccountMeta::new(nft_mint, false),
        AccountMeta::new(alice_nft_ata, false),
        AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
        AccountMeta::new_readonly(TOKEN_2022_PROGRAM_ID, false),
        AccountMeta::new_readonly(ATA_PROGRAM_ID, false),
        AccountMeta::new_readonly(system_program::id(), false),
    ];
    assert!(send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: w_accts.clone(),
        data: ix_data("withdraw_deck", &WithdrawArgs { exit_asset: 1, min_out: u64::MAX }),
    }]).is_err());

    let pre_gold = spl_amount(&env.svm, TransactionTarget::Base, &alice_tgold);
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: w_accts,
        data: ix_data("withdraw_deck", &WithdrawArgs { exit_asset: 1, min_out: 1 }),
    }]).expect("withdraw to tGOLD");
    assert!(spl_amount(&env.svm, TransactionTarget::Base, &alice_tgold) > pre_gold + 38_000_000);
    assert_eq!(spl_amount(&env.svm, TransactionTarget::Base, &alice_nft_ata), 0);

    // Verify cross-asset withdraw (tGOLD deck -> tUSD exit) also works with zero duplicate-account error
    let d2_pda = pda(&[DECK_SEED, &2u64.to_le_bytes()], &PROGRAM_ID);
    let d2: DeckAccount = read_account(&env.svm, TransactionTarget::Base, &d2_pda);
    let nft2 = Address::new_from_array(d2.nft_mint);
    let alice_tusd = ata(&alice.pubkey(), &env.tusd_mint, &TOKEN_PROGRAM_ID);
    let pre_alice_tusd = spl_amount(&env.svm, TransactionTarget::Base, &alice_tusd);
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new_readonly(env.config, false),
            AccountMeta::new_readonly(env.oracle, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(owner_decks, false),
            AccountMeta::new(d2_pda, false),
            AccountMeta::new_readonly(vault_auth, false),
            AccountMeta::new_readonly(escrow_auth, false),
            AccountMeta::new_readonly(router_auth, false),
            AccountMeta::new(env.vault_tgold, false),
            AccountMeta::new(env.escrow_tusd, false),
            AccountMeta::new(env.router_tusd, false),
            AccountMeta::new(env.router_tgold, false),
            AccountMeta::new_readonly(env.tusd_mint, false),
            AccountMeta::new(alice_tusd, false),
            AccountMeta::new(nft2, false),
            AccountMeta::new(ata(&alice.pubkey(), &nft2, &TOKEN_2022_PROGRAM_ID), false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
            AccountMeta::new_readonly(TOKEN_2022_PROGRAM_ID, false),
            AccountMeta::new_readonly(ATA_PROGRAM_ID, false),
            AccountMeta::new_readonly(system_program::id(), false),
        ],
        data: ix_data("withdraw_deck", &WithdrawArgs { exit_asset: 0, min_out: 260_000_000 }),
    }]).expect("withdraw tGOLD deck -> tUSD");
    assert!(spl_amount(&env.svm, TransactionTarget::Base, &alice_tusd) >= pre_alice_tusd + 265_000_000);

    // Verify same-asset withdraw (tUSD deck -> tUSD exit) cleanly returns principal
    let d3_id = deposit_deck(&mut env, &alice, 0, 0, 250_000_000).unwrap();
    let d3_pda = pda(&[DECK_SEED, &d3_id.to_le_bytes()], &PROGRAM_ID);
    let d3: DeckAccount = read_account(&env.svm, TransactionTarget::Base, &d3_pda);
    let nft3 = Address::new_from_array(d3.nft_mint);
    let pre_tusd_same = spl_amount(&env.svm, TransactionTarget::Base, &alice_tusd);
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new_readonly(env.config, false),
            AccountMeta::new_readonly(env.oracle, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(owner_decks, false),
            AccountMeta::new(d3_pda, false),
            AccountMeta::new_readonly(vault_auth, false),
            AccountMeta::new_readonly(escrow_auth, false),
            AccountMeta::new_readonly(router_auth, false),
            AccountMeta::new(env.vault_tusd, false),
            AccountMeta::new(env.escrow_tusd, false),
            AccountMeta::new(env.router_tusd, false),
            AccountMeta::new(env.router_tgold, false),
            AccountMeta::new_readonly(env.tusd_mint, false),
            AccountMeta::new(alice_tusd, false),
            AccountMeta::new(nft3, false),
            AccountMeta::new(ata(&alice.pubkey(), &nft3, &TOKEN_2022_PROGRAM_ID), false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
            AccountMeta::new_readonly(TOKEN_2022_PROGRAM_ID, false),
            AccountMeta::new_readonly(ATA_PROGRAM_ID, false),
            AccountMeta::new_readonly(system_program::id(), false),
        ],
        data: ix_data("withdraw_deck", &WithdrawArgs { exit_asset: 0, min_out: 250_000_000 }),
    }]).expect("withdraw tUSD deck -> tUSD");
    assert_eq!(spl_amount(&env.svm, TransactionTarget::Base, &alice_tusd), pre_tusd_same + 250_000_000);

    // Constant-product pool
    let pool_auth = pda(&[POOL_AUTH_SEED], &PROGRAM_ID);
    let admin_tgold = ata(&admin_kp.pubkey(), &gm, &TOKEN_PROGRAM_ID);
    drip(&mut env, &admin_kp, 1).unwrap();
    admin_mint(&mut env, gm, admin_tgold, 100_000_000_000);
    let admin_lp = ata(&env.admin.pubkey(), &env.lp_mint, &TOKEN_PROGRAM_ID);
    #[derive(BorshSerialize)]
    struct AddLiqArgs { tusd_d: u64, gold_d: u64, tusd_m: u64, gold_m: u64 }
    let lp_accts = vec![
        AccountMeta::new(env.admin.pubkey(), true),
        AccountMeta::new_readonly(env.config, false),
        AccountMeta::new(env.pool, false),
        AccountMeta::new_readonly(pool_auth, false),
        AccountMeta::new(env.lp_mint, false),
        AccountMeta::new(env.pool_tusd, false),
        AccountMeta::new(env.pool_tgold, false),
        AccountMeta::new(env.pool_lp_lock, false),
        AccountMeta::new(admin_tusd, false),
        AccountMeta::new(admin_tgold, false),
        AccountMeta::new(admin_lp, false),
        AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
        AccountMeta::new_readonly(ATA_PROGRAM_ID, false),
        AccountMeta::new_readonly(system_program::id(), false),
    ];
    send(&mut env.svm, TransactionTarget::Base, &env.admin.insecure_clone(), &[&env.admin], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: lp_accts.clone(),
        data: ix_data("add_liquidity", &AddLiqArgs { tusd_d: 26_500_000_000, gold_d: 10_000_000_000, tusd_m: 1, gold_m: 1 }),
    }]).expect("add_liquidity");

    #[derive(BorshSerialize)]
    struct SwapArgs { asset_in: u8, amount_in: u64, min_out: u64 }
    let alice_tusd = ata(&alice.pubkey(), &env.tusd_mint, &TOKEN_PROGRAM_ID);
    let pre_alice_gold = spl_amount(&env.svm, TransactionTarget::Base, &alice_tgold);
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new_readonly(env.config, false),
            AccountMeta::new(env.pool, false),
            AccountMeta::new_readonly(pool_auth, false),
            AccountMeta::new(env.pool_tusd, false),
            AccountMeta::new(env.pool_tgold, false),
            AccountMeta::new(alice_tusd, false),
            AccountMeta::new(alice_tgold, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
        ],
        data: ix_data("swap", &SwapArgs { asset_in: 0, amount_in: 265_000_000, min_out: 90_000_000 }),
    }]).expect("swap");
    assert!(spl_amount(&env.svm, TransactionTarget::Base, &alice_tgold) > pre_alice_gold + 95_000_000);

    let lp_bal = spl_amount(&env.svm, TransactionTarget::Base, &admin_lp);
    #[derive(BorshSerialize)]
    struct RemLiqArgs { shares: u64, tusd_m: u64, gold_m: u64 }
    send(&mut env.svm, TransactionTarget::Base, &env.admin.insecure_clone(), &[&env.admin], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: lp_accts,
        data: ix_data("remove_liquidity", &RemLiqArgs { shares: lp_bal / 2, tusd_m: 1, gold_m: 1 }),
    }]).expect("remove_liquidity");
    assert_eq!(spl_amount(&env.svm, TransactionTarget::Base, &env.pool_lp_lock), 1000);
}

#[test]
fn test_full_magicblock_per_vrf_crank_settle_flow() {
    let mut env = setup_protocol();
    let alice = Keypair::new();
    let bob = Keypair::new();
    let outsider = Keypair::new();
    env.svm.airdrop(&alice.pubkey(), 10_000_000_000).unwrap();
    env.svm.airdrop(&bob.pubkey(), 10_000_000_000).unwrap();
    env.svm.airdrop(&outsider.pubkey(), 2_000_000_000).unwrap();

    drip(&mut env, &alice, 0).unwrap();
    drip(&mut env, &bob, 0).unwrap();
    let deck_a_id = deposit_deck(&mut env, &alice, 0, 0, 100_000_000).unwrap();
    let deck_b_id = deposit_deck(&mut env, &bob, 2, 0, 100_000_000).unwrap();
    let deck_a_pda = pda(&[DECK_SEED, &deck_a_id.to_le_bytes()], &PROGRAM_ID);
    let deck_b_pda = pda(&[DECK_SEED, &deck_b_id.to_le_bytes()], &PROGRAM_ID);

    let admin_kp = env.admin.insecure_clone();
    let tm = env.tusd_mint;
    drip(&mut env, &admin_kp, 0).unwrap();
    let admin_tusd = ata(&admin_kp.pubkey(), &tm, &TOKEN_PROGRAM_ID);
    admin_mint(&mut env, tm, admin_tusd, 100_000_000_000);
    send(&mut env.svm, TransactionTarget::Base, &env.admin.insecure_clone(), &[&env.admin], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(env.admin.pubkey(), true),
            AccountMeta::new_readonly(env.config, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(admin_tusd, false),
            AccountMeta::new(env.escrow_tusd, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
        ],
        data: ix_data("fund_reserve", &50_000_000_000u64),
    }]).unwrap();
    for dpda in [deck_a_pda, deck_b_pda] {
        send(&mut env.svm, TransactionTarget::Base, &env.admin.insecure_clone(), &[&env.admin], vec![Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new_readonly(env.admin.pubkey(), true),
                AccountMeta::new_readonly(env.config, false),
                AccountMeta::new_readonly(env.oracle, false),
                AccountMeta::new(env.escrow_state, false),
                AccountMeta::new(dpda, false),
            ],
            data: ix_data("seed_escrow", &5_000_000u64),
        }]).unwrap();
    }

    let salt_a = [0xAAu8; 32];
    let salt_b = [0xBBu8; 32];
    let commit_a: [u8; 32] = Sha256::digest(salt_a).into();
    let commit_b: [u8; 32] = Sha256::digest(salt_b).into();

    let match_id = 1u64;
    let match_id_bytes = match_id.to_le_bytes();
    let match_pda = pda(&[MATCH_SEED, &match_id_bytes], &PROGRAM_ID);
    let secret_pda = pda(&[SECRET_SEED, &match_id_bytes], &PROGRAM_ID);
    let permission_pda = pda(&[b"permission:", secret_pda.as_ref()], &PERMISSION_PROGRAM_ID);

    #[derive(BorshSerialize)]
    struct CreateArgs { opp: [u8; 32], commit_a: [u8; 32] }
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new_readonly(alice.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new(env.config, false),
            AccountMeta::new_readonly(env.oracle, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(match_pda, false),
            AccountMeta::new(secret_pda, false),
            AccountMeta::new_readonly(system_program::id(), false),
        ],
        data: ix_data("create_challenge", &CreateArgs { opp: bob.pubkey().to_bytes(), commit_a }),
    }]).expect("create_challenge");

    // Verify expire_challenge rejects before TTL
    assert!(send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(match_pda, false),
        ],
        data: Vec::from(disc("expire_challenge")),
    }]).is_err());

    send(&mut env.svm, TransactionTarget::Base, &bob, &[&bob], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(bob.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new_readonly(env.oracle, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(deck_b_pda, false),
            AccountMeta::new(match_pda, false),
            AccountMeta::new(secret_pda, false),
        ],
        data: ix_data("accept_challenge", &commit_b),
    }]).expect("accept_challenge");

    // Delegate MatchAccount + MatchSecret to MagicSVM validator
    let val = env.svm.validator_identity();
    let buf_m = pda(&[b"buffer", match_pda.as_ref()], &PROGRAM_ID);
    let del_rec_m = pda(&[b"delegation", match_pda.as_ref()], &DELEGATION_PROGRAM_ID);
    let del_meta_m = pda(&[b"delegation-metadata", match_pda.as_ref()], &DELEGATION_PROGRAM_ID);
    let buf_s = pda(&[b"buffer", secret_pda.as_ref()], &PROGRAM_ID);
    let del_rec_s = pda(&[b"delegation", secret_pda.as_ref()], &DELEGATION_PROGRAM_ID);
    let del_meta_s = pda(&[b"delegation-metadata", secret_pda.as_ref()], &DELEGATION_PROGRAM_ID);

    let make_del_ix = |payer_pk: Address| Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(payer_pk, true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new_readonly(val, false),
            AccountMeta::new(buf_m, false),
            AccountMeta::new(del_rec_m, false),
            AccountMeta::new(del_meta_m, false),
            AccountMeta::new(match_pda, false),
            AccountMeta::new(buf_s, false),
            AccountMeta::new(del_rec_s, false),
            AccountMeta::new(del_meta_s, false),
            AccountMeta::new(secret_pda, false),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new_readonly(DELEGATION_PROGRAM_ID, false),
            AccountMeta::new_readonly(system_program::id(), false),
        ],
        data: ix_data("delegate_match", &match_id),
    };
    assert!(send(&mut env.svm, TransactionTarget::Base, &outsider, &[&outsider], vec![make_del_ix(outsider.pubkey())]).is_err());
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![make_del_ix(alice.pubkey())]).expect("delegate_match");

    assert_eq!(env.svm.get_account_for(TransactionTarget::Base, &match_pda).unwrap().owner, DELEGATION_PROGRAM_ID);
    assert_eq!(env.svm.get_account_for(TransactionTarget::Ephemeral, &match_pda).unwrap().owner, PROGRAM_ID);

    // TEE (PER): seal_match creates private EphemeralPermission on MatchSecret
    send(&mut env.svm, TransactionTarget::Ephemeral, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new_readonly(match_pda, false),
            AccountMeta::new(secret_pda, false),
            AccountMeta::new(permission_pda, false),
            AccountMeta::new_readonly(PERMISSION_PROGRAM_ID, false),
            AccountMeta::new(EPHEMERAL_VAULT_ID, false),
            AccountMeta::new_readonly(MAGIC_PROGRAM_ID, false),
        ],
        data: Vec::from(disc("seal_match")),
    }]).expect("seal_match");

    // PER Confidentiality Check: outsider cannot read MatchSecret inside TEE while MatchAccount remains public
    env.svm.set_authorized_user(Some(outsider.pubkey()));
    assert!(env.svm.get_account_for(TransactionTarget::Ephemeral, &secret_pda).is_none());
    assert!(env.svm.get_account_for(TransactionTarget::Ephemeral, &match_pda).is_some());
    env.svm.set_authorized_user(None);

    // Reveal secrets inside TEE (wrong commitment fails, true salts pass)
    #[derive(BorshSerialize)]
    struct RevealArgs { side: u8, salt: [u8; 32] }
    assert!(send(&mut env.svm, TransactionTarget::Ephemeral, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(alice.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new_readonly(match_pda, false),
            AccountMeta::new(secret_pda, false),
        ],
        data: ix_data("reveal_secret", &RevealArgs { side: 0, salt: [0x11; 32] }),
    }]).is_err());

    send(&mut env.svm, TransactionTarget::Ephemeral, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(alice.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new_readonly(match_pda, false),
            AccountMeta::new(secret_pda, false),
        ],
        data: ix_data("reveal_secret", &RevealArgs { side: 0, salt: salt_a }),
    }]).expect("alice reveal");
    send(&mut env.svm, TransactionTarget::Ephemeral, &bob, &[&bob], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(bob.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new_readonly(match_pda, false),
            AccountMeta::new(secret_pda, false),
        ],
        data: ix_data("reveal_secret", &RevealArgs { side: 1, salt: salt_b }),
    }]).expect("bob reveal");

    // VRF request on TEE -> warp_to_slot executes callback_resolve_battle
    let pre_vrf_slot = env.svm.ephemeral().get_sysvar::<Clock>().slot;
    let prog_identity = pda(&[b"identity"], &PROGRAM_ID);
    let vrf_cu = send(&mut env.svm, TransactionTarget::Ephemeral, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new(match_pda, false),
            AccountMeta::new_readonly(secret_pda, false),
            AccountMeta::new(DEFAULT_EPHEMERAL_QUEUE, false),
            AccountMeta::new_readonly(prog_identity, false),
            AccountMeta::new_readonly(VRF_PROGRAM_ID, false),
            AccountMeta::new_readonly(SYSVAR_SLOTHASHES_ID, false),
            AccountMeta::new_readonly(system_program::id(), false),
        ],
        data: ix_data("request_battle_vrf", &[0x55u8; 32]),
    }]).expect("request_battle_vrf");

    let target_vrf_slot = pre_vrf_slot + 2;
    let vrf_res = env.svm.warp_to_slot(target_vrf_slot);
    assert!(!vrf_res.is_empty() && vrf_res.iter().all(|r| r.is_ok()), "VRF callback failed (pre_slot={pre_vrf_slot}): {vrf_res:?}");
    let m_after_vrf: MatchAccount = read_account(&env.svm, TransactionTarget::Ephemeral, &match_pda);
    assert_eq!(m_after_vrf.status, 3);
    assert_ne!(m_after_vrf.seed, [0u8; 32]);

    // Unauthorized direct call to crank_tick without crank_signer_pda must fail
    let crank_signer = pda(&[b"crank-executor", match_pda.as_ref()], &CRANK_PROGRAM_ID);
    assert!(send(&mut env.svm, TransactionTarget::Ephemeral, &outsider, &[&outsider], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(match_pda, false),
            AccountMeta::new_readonly(outsider.pubkey(), true),
        ],
        data: Vec::from(disc("crank_tick")),
    }]).is_err());

    // Scheduled Crank drives battle rounds autonomously via warp_to_slot
    send(&mut env.svm, TransactionTarget::Ephemeral, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(match_pda, false),
            AccountMeta::new_readonly(crank_signer, false),
            AccountMeta::new_readonly(MAGIC_PROGRAM_ID, false),
        ],
        data: Vec::from(disc("start_battle_crank")),
    }]).expect("start_battle_crank");

    let mut cur_slot = target_vrf_slot + 2;
    let mut completed = false;
    let mut crank_ticks = 0usize;
    for _ in 0..80 {
        let res = env.svm.warp_to_slot(cur_slot);
        for r in res {
            assert!(r.is_ok(), "crank_tick failed at slot {cur_slot}: {r:?}");
            crank_ticks += 1;
        }
        let m: MatchAccount = read_account(&env.svm, TransactionTarget::Ephemeral, &match_pda);
        if m.status == 4 {
            completed = true;
            break;
        }
        cur_slot += 3;
    }
    assert!(completed && crank_ticks >= 1);

    let m_done: MatchAccount = read_account(&env.svm, TransactionTarget::Ephemeral, &match_pda);
    let expected = simulate(m_done.seed, m_done.tier_a, m_done.tier_b);
    assert_eq!(m_done.winner_side, expected.winner_side);
    assert_eq!(m_done.rounds, expected.rounds);
    assert_eq!(m_done.hp_share_a, expected.hp_share_a);
    assert_eq!(m_done.hp_share_b, expected.hp_share_b);

    // Finalize & undelegate back to L1
    send(&mut env.svm, TransactionTarget::Ephemeral, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new(match_pda, false),
            AccountMeta::new(secret_pda, false),
            AccountMeta::new(permission_pda, false),
            AccountMeta::new_readonly(PERMISSION_PROGRAM_ID, false),
            AccountMeta::new(EPHEMERAL_VAULT_ID, false),
            AccountMeta::new_readonly(MAGIC_PROGRAM_ID, false),
            AccountMeta::new(MAGIC_CONTEXT_ID, false),
        ],
        data: Vec::from(disc("finalize_and_undelegate")),
    }]).expect("finalize_and_undelegate");

    assert_eq!(env.svm.get_account_for(TransactionTarget::Base, &match_pda).unwrap().owner, PROGRAM_ID);
    assert_eq!(env.svm.get_account_for(TransactionTarget::Base, &secret_pda).unwrap().owner, PROGRAM_ID);

    // L1 settlement
    let profile_a = pda(&[PLAYER_SEED, alice.pubkey().as_ref()], &PROGRAM_ID);
    let profile_b = pda(&[PLAYER_SEED, bob.pubkey().as_ref()], &PROGRAM_ID);
    let escrow_auth = pda(&[ESCROW_AUTH_SEED], &PROGRAM_ID);

    let settle_cu = send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new(env.config, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(match_pda, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(deck_b_pda, false),
            AccountMeta::new(profile_a, false),
            AccountMeta::new(profile_b, false),
            AccountMeta::new_readonly(escrow_auth, false),
            AccountMeta::new(env.escrow_tusd, false),
            AccountMeta::new(env.prize_tusd, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
            AccountMeta::new_readonly(system_program::id(), false),
        ],
        data: Vec::from(disc("settle_match")),
    }]).expect("settle_match");

    let m_settled: MatchAccount = read_account(&env.svm, TransactionTarget::Base, &match_pda);
    assert_eq!(m_settled.status, 5);
    let pa: PlayerProfile = read_account(&env.svm, TransactionTarget::Base, &profile_a);
    let pb: PlayerProfile = read_account(&env.svm, TransactionTarget::Base, &profile_b);
    let (exp_a, exp_b) = update_pair(500, 500, m_done.winner_side);
    assert_eq!(pa.rating, exp_a);
    assert_eq!(pb.rating, exp_b);

    let es: YieldEscrowState = read_account(&env.svm, TransactionTarget::Base, &env.escrow_state);
    assert_eq!(es.total_locked, 0);
    assert_eq!(
        spl_amount(&env.svm, TransactionTarget::Base, &env.escrow_tusd),
        es.reserve + es.total_balances + es.total_locked
    );
    if m_done.winner_side != 2 {
        assert_eq!(spl_amount(&env.svm, TransactionTarget::Base, &env.prize_tusd), 5_000);
    }
    eprintln!(
        "MagicSVM PASS: rounds={}, winnerSide={}, crankTicks={crank_ticks}, vrfCU={vrf_cu}, settleCU={settle_cu}",
        m_done.rounds, m_done.winner_side
    );
}

#[test]
fn test_expire_and_reclaim_safety() {
    let mut env = setup_protocol();
    let alice = Keypair::new();
    let bob = Keypair::new();
    env.svm.airdrop(&alice.pubkey(), 10_000_000_000).unwrap();
    env.svm.airdrop(&bob.pubkey(), 10_000_000_000).unwrap();
    drip(&mut env, &alice, 0).unwrap();
    drip(&mut env, &bob, 0).unwrap();

    let deck_a_id = deposit_deck(&mut env, &alice, 1, 0, 100_000_000).unwrap();
    let deck_b_id = deposit_deck(&mut env, &bob, 1, 0, 100_000_000).unwrap();
    let deck_a_pda = pda(&[DECK_SEED, &deck_a_id.to_le_bytes()], &PROGRAM_ID);
    let deck_b_pda = pda(&[DECK_SEED, &deck_b_id.to_le_bytes()], &PROGRAM_ID);

    let admin_kp = env.admin.insecure_clone();
    let tm = env.tusd_mint;
    drip(&mut env, &admin_kp, 0).unwrap();
    let admin_tusd = ata(&admin_kp.pubkey(), &tm, &TOKEN_PROGRAM_ID);
    admin_mint(&mut env, tm, admin_tusd, 10_000_000_000);
    send(&mut env.svm, TransactionTarget::Base, &env.admin.insecure_clone(), &[&env.admin], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(env.admin.pubkey(), true),
            AccountMeta::new_readonly(env.config, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(admin_tusd, false),
            AccountMeta::new(env.escrow_tusd, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
        ],
        data: ix_data("fund_reserve", &5_000_000_000u64),
    }]).unwrap();
    for d in [deck_a_pda, deck_b_pda] {
        send(&mut env.svm, TransactionTarget::Base, &env.admin.insecure_clone(), &[&env.admin], vec![Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new_readonly(env.admin.pubkey(), true),
                AccountMeta::new_readonly(env.config, false),
                AccountMeta::new_readonly(env.oracle, false),
                AccountMeta::new(env.escrow_state, false),
                AccountMeta::new(d, false),
            ],
            data: ix_data("seed_escrow", &2_000_000u64),
        }]).unwrap();
    }

    // Match 1: Expire after 1h TTL
    #[derive(BorshSerialize)]
    struct CreateArgs { opp: [u8; 32], commit_a: [u8; 32] }
    let m1_pda = pda(&[MATCH_SEED, &1u64.to_le_bytes()], &PROGRAM_ID);
    let s1_pda = pda(&[SECRET_SEED, &1u64.to_le_bytes()], &PROGRAM_ID);
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new_readonly(alice.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new(env.config, false),
            AccountMeta::new_readonly(env.oracle, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(m1_pda, false),
            AccountMeta::new(s1_pda, false),
            AccountMeta::new_readonly(system_program::id(), false),
        ],
        data: ix_data("create_challenge", &CreateArgs { opp: [0; 32], commit_a: [0; 32] }),
    }]).unwrap();

    let mut clk = env.svm.get_sysvar::<Clock>();
    clk.unix_timestamp += 3_601;
    env.svm.set_sysvar(&clk);
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(m1_pda, false),
        ],
        data: Vec::from(disc("expire_challenge")),
    }]).unwrap();
    let da: DeckAccount = read_account(&env.svm, TransactionTarget::Base, &deck_a_pda);
    assert_eq!(da.active_match, 0);
    assert_eq!(da.locked, 0);
    assert_eq!(da.escrow_balance, 2_000_000);

    // Match 2: Accepted, never resolved on ER -> reclaimed on L1 after 600s
    let m2_pda = pda(&[MATCH_SEED, &2u64.to_le_bytes()], &PROGRAM_ID);
    let s2_pda = pda(&[SECRET_SEED, &2u64.to_le_bytes()], &PROGRAM_ID);
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(alice.pubkey(), true),
            AccountMeta::new_readonly(alice.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new(env.config, false),
            AccountMeta::new_readonly(env.oracle, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(m2_pda, false),
            AccountMeta::new(s2_pda, false),
            AccountMeta::new_readonly(system_program::id(), false),
        ],
        data: ix_data("create_challenge", &CreateArgs { opp: [0; 32], commit_a: [0; 32] }),
    }]).unwrap();
    send(&mut env.svm, TransactionTarget::Base, &bob, &[&bob], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(bob.pubkey(), true),
            AccountMeta::new_readonly(PROGRAM_ID, false),
            AccountMeta::new_readonly(env.oracle, false),
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(deck_b_pda, false),
            AccountMeta::new(m2_pda, false),
            AccountMeta::new(s2_pda, false),
        ],
        data: ix_data("accept_challenge", &[0u8; 32]),
    }]).unwrap();

    // Too early reclaim rejected
    assert!(send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(m2_pda, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(deck_b_pda, false),
        ],
        data: Vec::from(disc("reclaim_stuck_match")),
    }]).is_err());

    let mut clk2 = env.svm.get_sysvar::<Clock>();
    clk2.unix_timestamp += 601;
    env.svm.set_sysvar(&clk2);
    send(&mut env.svm, TransactionTarget::Base, &alice, &[&alice], vec![Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(env.escrow_state, false),
            AccountMeta::new(m2_pda, false),
            AccountMeta::new(deck_a_pda, false),
            AccountMeta::new(deck_b_pda, false),
        ],
        data: Vec::from(disc("reclaim_stuck_match")),
    }]).unwrap();
    let da2: DeckAccount = read_account(&env.svm, TransactionTarget::Base, &deck_a_pda);
    assert_eq!(da2.active_match, 0);
    assert_eq!(da2.locked, 0);
}

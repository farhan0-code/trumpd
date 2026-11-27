# Trumpd

**Lock your deck. Stake your yield. Win the pot.**

Trumpd is a yield-funded collectibles card battle game and liquidity pool on Solana Devnet. Players deposit Devnet tokens into a Token-2022 NonTransferable Deck NFT, earn live oracle-backed yield escrow, and battle 1v1 using a shared Rust card engine across browser WebAssembly practice, MagicBlock Private Ephemeral Rollups (PER TEE), Ephemeral VRF, and Autonomous Cranks.

## Overview

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 14 (App Router), React 18, TypeScript, Phaser 3, Three.js, Solana Wallet Standard |
| Engine | Shared Rust engine (`trumpd-engine`), compiled to `engine.wasm` for offline practice/replay and SBF for on-chain settlement |
| On-chain | Anchor `1.0.2` program (`trumpd`) with Token-2022 NonTransferable Deck NFTs, Reserve Escrow, RateOracle, and Constant-Product AMM |
| Ephemeral Rollup | MagicBlock PER (Intel TDX TEE) with `EphemeralPermission`, Ephemeral VRF, Scheduled Cranks (`ScheduleTask`), and Session Keys v2 |
| Keeper | TypeScript off-chain feed reader syncing live Raydium CLMM / PAXG oracle rates onto Solana Devnet |

### Game modes

- **Offline / Browser Practice** (`/`) — Three-round single-player bracket, card theater showcase, booster pack opening, and collection explorer running in the browser with no on-chain transaction fees per turn.
- **Onchain Practice** (`/play?mode=practice`) — Creates a real Devnet challenge targeted at the local Practice Bot (`D5U6JyxaabsUPdDBPi1xPVeSTimP5C14fHn3nUyNAy9Y`), which accepts with its own Deck NFT, delegates to MagicBlock TEE, resolves via VRF + Crank, settles on L1, and updates Elo ratings.
- **Online Ranked Arena** (`/play`, `/arena`, `/leaderboard`) — Player-vs-player 1v1 auto-battles wagering up to `0.1%` (`10 bps`) of each deck's accrued `tUSD` yield escrow (or Rank-only when unfunded). Winners claim `95%` of the loser's stake (`5%` goes to `prizePool`), with `K = 32` Elo starting at `500`.

### How it works (high level)

1. **Solana L1 Vault & Matchmaking** checks out a `DeckAccount` and NonTransferable Token-2022 Deck NFT (`deposit_deck`), tracks yield accrual (`checkpoint_yield`) from Devnet `RateOracle`, and opens or joins matches (`create_challenge`, `accept_challenge`) with SHA-256 salt commitments in `MatchSecret`.
2. **MagicBlock PER TEE** delegates `MatchAccount` and `MatchSecret` to `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`, seals `MatchSecret` via `CreateEphemeralPermissionCpi` (`seal_match`), verifies player salt reveals (`reveal_secret`), requests verifiable entropy (`request_battle_vrf` / `callback_resolve_battle`), and runs deterministic Rust battle rounds via scheduled crank (`start_battle_crank` / `crank_tick`) with manual step fallback (`step_battle_manual`).
3. **Browsers** fetch settled `MatchAccount.seed` bytes and execute `/engine.wasm` (`simulateWithLogWasm`) to replay the battle bit-for-bit identically to the on-chain state machine.
4. **Settlement** cancels any active crank, closes the PER permission, commits and undelegates accounts back to L1 (`finalize_and_undelegate`), and runs `settle_match` to transfer escrow stakes, credit `prizePool`, update `PlayerProfile` Elo, and unlock both decks.

Program: `AbjKEpNS369UgcipakpVZVTSkLyL4NLMFVWYzhbcfPFz` (Devnet)  
Anchor IDL (`ProgramMetadata`): `BgNsqq1FV4murboMeVYdv5AGSBKnqLzr1ndEMqC7byQ9`  

Base RPC: `https://rpc.magicblock.app/devnet`  
Magic Router RPC: `https://devnet-router.magicblock.app`  
PER TEE RPC: `https://devnet-tee.magicblock.app` (Validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`)  
Ephemeral VRF Queue: `5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc`  
Session Keys v2: `KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5`

## Play

- **Navigation:** Home menu (`/`), Quick Match / Practice (`/play`), Leaderboard (`/leaderboard`), Collection (`/collection`), Packs (`/packs`), and Vault / DeFi console (`/deposit`, `/decks`, `/arena`, `/pool`, `/withdraw`, `/match/[id]`).
- **Tiers & Decks:** Three classes — **Guardian** (`0`, Grass), **Balanced** (`1`, Lightning), and **Degen** (`2`, Fire) — backed by 24 tactical card definitions (8 per tier; 3 active + 5 bench/hand). Minting requires at least `10 tUSD` (`10_000_000`, 6 decimals) of `tUSD` (`0`) or `tGOLD` (`1`) value, up to `5` active decks per wallet (`OwnerDecks`).
- **Yield & AMM Pool:** Deposited principal never moves during battles. Yield accrues continuously in `tUSD` from a funded `YieldEscrowState` reserve based on `RateOracle` cumulative rates updated by the keeper. Players can provide liquidity, swap between `tUSD` and `tGOLD` with a `0.3%` LP fee (`30 bps`), or withdraw principal + remaining escrow in either asset.
- **No Frontend Secrets Required:** Wallets connect over Solana Wallet Standard (`@wallet-standard/app`) using `solana:signTransaction` and `solana:signMessage`. Practice Bot (`/api/practice`), gas starter drip (`/api/starter`), settler (`/api/settle`), and local keeper/scripts read the funded Devnet signer at `~/.config/solana/id.json` with zero `.env` files.

### Program & account costs (Devnet)

Deploying the compiled Anchor SBF binary (`974,368` bytes) required `4.950668 SOL` in executable program data rent. Active on-chain account allocations observed on Devnet include:

- `ProtocolConfig`: `161` bytes
- `RateOracle`: `128` bytes
- `YieldEscrowState`: `33` bytes
- `LiquidityPool`: `130` bytes
- SPL Mint (`tUSD`, `tGOLD`, `LP`): `82` bytes each
- `MatchAccount`: `3,556,000` lamports rent on Devnet (`delegated` to MagicBlock PER TEE during active battles)

## Architecture

```
Browser (Next.js + WASM)            MagicBlock PER TEE               Solana Devnet L1
────────────────────────            ──────────────────               ────────────────
Wallet Standard sign    ──────────────────────────────────────────►  Vault / Deck NFT / Escrow
TEE JWT auth + seal     ─────────►  seal_match + reveal_secret  ◄──  delegate_match + commitments
Battle log replay (WASM) ◄────────  VRF callback + Crank ticks  ──►  finalize_and_undelegate + settle_match
```

All browser actions require real Solana / TEE transactions (no mocked balances or local test chains). Replay verification on `/play` and `/match/[id]` re-runs `trumpd_engine` compiled to `/engine.wasm` against the finalized `MatchAccount.seed`, `tierA`, and `tierB` and checks round count (`<= 15`), winner pubkey, and HP shares bit-for-bit against on-chain settlement.

The off-chain `/api/practice` and `/api/settle` routes share a serialized queue (`resolveMatchQueued`) with cached TEE auth tokens, `35s` job timeout guards, automatic L1 fallback recovery, and automatic client-side polling/retry on `/play`.

## Recovery and authority

- **Open Challenge Expiry (`expire_challenge`):** Open challenges expire after `3,600` seconds (`CHALLENGE_TTL`). Anyone can expire an unaccepted challenge to unlock the creator's deck (`active_match = 0`, staked yield returned to `escrow_balance`).
- **Stuck Match Recovery (`reclaim_stuck_match`):** Accepted matches that remain unsettled on L1 past `600` seconds (`RECLAIM_TIMEOUT_SECS`) without undelegation can be reclaimed on L1 so locked stakes and both decks are safely released.
- **PER Confidentiality & Permission Teardown:** `seal_match` attaches an `EphemeralPermission` (`ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1`, `is_private = true`, `members = []`) to `MatchSecret` before `reveal_secret` runs. `finalize_and_undelegate` cancels active crank tasks, closes the permission via `CloseEphemeralPermissionCpi`, and commits both PDAs back to L1.
- **Session Keys & Wallet Scopes:** `verify_player_or_session` authorizes either a direct player signature or an unexpired `SessionTokenV2` PDA bound to `AbjKEpNS369UgcipakpVZVTSkLyL4NLMFVWYzhbcfPFz` (`KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5`). Vault withdrawals always require the deck owner's direct wallet signature.

## Development

### Prerequisites

Node.js 22+, `pnpm` 10.28+, Rust, Solana CLI, and Anchor `1.0.2`. SBF program builds and the `tests-svm` MagicSVM tests run in Linux/WSL or macOS (`libsodium-sys-stable` in `tests-svm` requires a Unix C build environment); Rust engine tests and the Next.js frontend run on Windows, Linux, and macOS. No frontend `.env` files are required.

```sh
pnpm --dir app install
pnpm --dir app dev
pnpm --dir app typecheck
pnpm --dir app test:game
pnpm --dir app build
```

Build the shared Rust battle engine, browser WASM binary, and Anchor SBF program (Linux/WSL):

```sh
cargo test -p trumpd-engine --features serde
cargo build -p trumpd-engine --target wasm32-unknown-unknown --release --features wasm
cp target/wasm32-unknown-unknown/release/trumpd_engine.wasm app/public/engine.wasm
cargo +solana build --manifest-path programs/trumpd/Cargo.toml --target sbpf-solana-solana --release
cp target/sbpf-solana-solana/release/trumpd.so target/deploy/trumpd.so
anchor idl build -p trumpd -o shared/idl.json
```

Sync shared addresses/IDL into `app/lib/shared/` and run the Devnet oracle keeper (`keeper/`):

```sh
pnpm sync
pnpm --dir keeper dry
pnpm keeper
```

### Project structure

```
trumpd/
├── app/                  # Next.js 14 frontend, wallet/TEE clients, Three.js + Phaser 3 UI, API routes
├── crates/engine/        # Shared deterministic Rust battle engine & Elo math (SBF + engine.wasm)
├── keeper/               # Off-chain Devnet RateOracle sync reading shared feed snapshots
├── programs/trumpd/      # Anchor 1.0.2 Solana program (Vault, Oracle, AMM Pool, Arena, MagicBlock PER/VRF/Crank)
├── scripts/              # Devnet deploy/verify/E2E scripts and security hygiene scan
├── shared/               # Program addresses, Anchor IDL, card catalog, oracle snapshots
└── tests-svm/            # MagicSVM Rust integration test suite (PER + VRF + Cranks + Vault + Pool)
```

### Vercel deployment

Vercel uses the checked-in `app/vercel.json`: framework **Next.js**, install command `cd .. && pnpm install --frozen-lockfile`, and build command `pnpm run build`. Set the Vercel project **Root Directory** to `app` (keeping **"Include source files outside of the Root Directory"** enabled so `../shared` and workspace `pnpm-lock.yaml` resolve cleanly), select Node.js `22.x`, and deploy `main`.

Client-side Devnet passes, Wallet Standard signing, offline/WASM practice, collection, booster packs, Vault, AMM pool, leaderboard, `/match/[id]`, and client-signed PvP TEE matches work on Vercel with zero environment variables. On Vercel's serverless runtime, `/api/track` and `/api/stats` store ephemeral logs under `/tmp/trumpd-stats`, `/api/starter` falls back to Devnet `requestAirdrop`, and optional `SOLANA_SECRET_KEY` / `STATS_KEY` environment variables may be set in Vercel Project Settings if hosting the Devnet Practice Bot treasury remotely.

## Verification

- **Engine unit suite (`cargo test -p trumpd-engine --features serde`):** `6` Rust tests passed (`stats_match_catalog`, `base_damage_matches_spec`, `deterministic_simulate_matches_step_round`, `mirror_matches_fair_across_sample`, `triangle_balance_1000_matches`, and `elo_matches_solidity`).
- **Frontend, wallet & WASM tests (`pnpm --dir app test`):** `13` Node tests passed (`7` `test:game` tests covering energy, knockouts, win states, `102` card assets, and `engine.wasm` parity; `6` `test:product` tests covering Devnet Pass keypair generation, storage round-trip, CLI JSON export, and airdrop cooldown/validation).
- **Typecheck & production build (`pnpm --dir app typecheck && pnpm --dir app build`):** Cleanly builds all `20` Next.js static and dynamic routes with zero TypeScript errors.
- **Live Devnet & MagicBlock verification (`node scripts/verify-contracts.mjs`):** Confirmed deployed program `AbjKEpNS369UgcipakpVZVTSkLyL4NLMFVWYzhbcfPFz` (`974,368` bytes executable data, `30` IDL instructions), on-chain `ProgramMetadata` IDL account `BgNsqq1FV4murboMeVYdv5AGSBKnqLzr1ndEMqC7byQ9`, all `7` initialized Devnet PDAs/mints (`config`, `oracle`, `escrowState`, `pool`, `tusdMint`, `tgoldMint`, `lpMint`), live MagicBlock Router and TEE health (`ok`), and saved live Devnet E2E proofs (`e2e-arena.json` passing PER confidentiality + 12-round WASM parity + `484`/`516` Elo settlement on Match `#5`; `e2e-lp.json` passing faucet, LP add/remove, bidirectional swaps, yield checkpoint, and same/cross-asset withdrawals).
- **MagicSVM integration suite (`tests-svm/tests/trumpd_e2e.rs`):** Contains `3` compiled-program integration tests (`test_faucet_vault_oracle_pool_withdraw`, `test_full_magicblock_per_vrf_crank_settle_flow`, `test_expire_and_reclaim_safety`) covering Token-2022 Deck NFTs, PER confidentiality, VRF callback, Crank ticks, L1 settlement, AMM math, challenge expiry, and stuck-match reclaim; run inside Linux/WSL:

```sh
cargo +stable test --manifest-path tests-svm/Cargo.toml -- --nocapture
```

Live Devnet scripts read the funded signer at `~/.config/solana/id.json` and spend Devnet SOL:

```sh
node scripts/deploy-devnet.mjs
node scripts/e2e-arena.mjs
node scripts/e2e-lp.mjs
node scripts/verify-contracts.mjs
```

Browser wallet extension flows (Phantom / Solflare / Backpack `solana:signTransaction` and `solana:signMessage`) require a wallet-enabled browser on Devnet; browser Devnet Passes generate ephemeral Devnet keys in `localStorage`.

## Secret handling

`pnpm security` (`node scripts/security-check.mjs`) scans all tracked and non-ignored source files for private key PEM headers, credential tokens, literal secrets, and 64-byte key arrays, and checks Git exclusions. `.env*`, `*keypair.json`, `scripts/.wallets/`, `target/`, `app/.next/`, `data/`, `.agents/`, and `test-results/` are ignored in `.gitignore`. Frontend bundles contain only public Devnet RPC URLs, program IDs, and PDA addresses. The scan found `0` issues across all `122` scanned files. It is a pattern scan rather than a formal security audit.

## References

- [MagicBlock Ephemeral Rollups Documentation](https://docs.magicblock.gg/pages/get-started/how-integrate-your-program/quickstart)
- [MagicBlock Private Ephemeral Rollups (PER) & Access Control](https://docs.magicblock.gg/pages/private-ephemeral-rollups-pers/introduction/how-does-it-work)
- [LiteSVM / MagicSVM](https://github.com/LiteSVM/litesvm)
- [Solana Token-2022 Program](https://spl.solana.com/token-2022)

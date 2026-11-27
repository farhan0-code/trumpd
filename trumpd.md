# Trumpd — Solana & MagicBlock Technical Spec

Trumpd turns yield-bearing Solana Vault positions into collectible Token-2022 NonTransferable battle decks for ranked online play and instant practice matches. Principal stays strictly locked in the protocol vault; only accrued escrow yield is wagered.

## Architecture Overview

1. **Vault & Yield Escrow (`DepositDeck`, `CheckpointYield`, `WithdrawDeck`)**
   - Players claim Devnet `tUSD` (6 decimals) or `tGOLD` (9 decimals) once every 24h from `faucet_drip`.
   - Depositing >= $10 USD (`10_000_000` micro-USD) mints a `DeckAccount` PDA and a **Token-2022 NonTransferable** Deck NFT.
   - Yield accrues continuously in `tUSD` from a funded `YieldEscrowState` reserve based on live Raydium CLMM / PAXG market feeds written to Devnet `RateOracle`.
   - Withdrawing burns the Token-2022 NFT, pays principal + remaining escrow in either `tUSD` or `tGOLD`, and retires the deck.

2. **Matchmaking & Confidential Battle Execution (L1 + MagicBlock TEE + VRF + Scheduled Cranks)**
   - **L1 (`create_challenge`, `accept_challenge`)**: Locks `0.1%` of deposit value from each player's accrued yield escrow (or enters Rank-only mode) and records SHA-256 salt commitments (`commit_a`, `commit_b`) in `MatchSecret`.
   - **Delegation (`delegate_match`)**: Transfers `MatchAccount` and `MatchSecret` to MagicBlock TEE (`MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`).
   - **PER Confidentiality (`seal_match`, `reveal_secret`)**: Calls `CreateEphemeralPermissionCpi` on `MatchSecret` inside Intel TDX so outsiders cannot read private salts while `MatchAccount` stays visible. Players reveal their salts against their L1 commitments.
   - **VRF (`request_battle_vrf`, `callback_resolve_battle`)**: Requests verifiable randomness on `DEFAULT_EPHEMERAL_QUEUE` (`5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc`). Callback combines VRF entropy + private salts to seed `BattleState`.
   - **Autonomous Cranks (`start_battle_crank`, `crank_tick`, `step_battle_manual`)**: Schedules a MagicBlock `ScheduleTask` crank running `crank_tick` autonomously round-by-round via `crank_signer_pda`.
   - **Finalization & Settlement (`finalize_and_undelegate`, `settle_match`)**: Cancels active crank, closes PER permission, commits & undelegates state back to Solana L1, awards `95%` of loser's stake + `5%` to prize pool, and updates on-chain Elo (`K = 32`, starting rating `500`).

3. **Bit-Identical Determinism (`crates/engine` -> `sbpf` + `wasm32`)**
   - Every random roll in `BattleState` uses SHA-256 (`solana_sha256_hasher::hashv` on-chain, `sha2::Sha256` on host/WASM).
   - `app/public/engine.wasm` replays settled matches from `MatchAccount.seed` with exact round-by-round and damage parity against the on-chain state.

4. **Session Keys (`SessionTokenV2`)**
   - All arena & ER instructions authenticate either the player's direct wallet signature or an unexpired `SessionTokenV2` PDA under `KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5`.

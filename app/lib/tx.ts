import { BN } from "@coral-xyz/anchor";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
} from "@solana/spl-token";
import { Keypair, PublicKey, SYSVAR_SLOT_HASHES_PUBKEY, SystemProgram, Transaction } from "@solana/web3.js";
import {
  EPHEMERAL_VAULT_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  MAGIC_TEE_RPC,
  PERMISSION_PROGRAM_ID,
  TEE_VALIDATOR,
  DEFAULT_EPHEMERAL_QUEUE,
  DELEGATION_PROGRAM_ID,
  VRF_PROGRAM_ID,
  baseConnection,
  teeConnection,
} from "./chain";
import { PROGRAM_ID, getProgram } from "./contracts";
import {
  VAULT_ROLE_ESCROW_TUSD,
  VAULT_ROLE_POOL_LP_LOCK,
  VAULT_ROLE_POOL_TGOLD,
  VAULT_ROLE_POOL_TUSD,
  VAULT_ROLE_PRIZE_TUSD,
  VAULT_ROLE_ROUTER_TGOLD,
  VAULT_ROLE_ROUTER_TUSD,
  VAULT_ROLE_VAULT_TGOLD,
  VAULT_ROLE_VAULT_TUSD,
  arenaAuthPda,
  ataAddress,
  claimPda,
  configPda,
  crankSignerPda,
  deckNftMintPda,
  deckPda,
  delegationPdas,
  escrowAuthPda,
  escrowStatePda,
  faucetAuthPda,
  lpMintPda,
  matchPda,
  oraclePda,
  ownerDecksPda,
  permissionPda,
  playerPda,
  poolAuthPda,
  poolPda,
  programIdentityPda,
  protocolVaultPda,
  routerAuthPda,
  secretPda,
  tgoldMintPda,
  token2022AtaAddress,
  tusdMintPda,
  vaultAuthPda,
} from "./pda";
import { makeSaltCommitment, saveMatchSalt, ZERO_32 } from "./secrets";

export function mintForAsset(asset: number): PublicKey {
  return asset === 0 ? tusdMintPda(PROGRAM_ID) : tgoldMintPda(PROGRAM_ID);
}

export async function buildFaucetDripTx(owner: PublicKey, asset: number): Promise<Transaction> {
  const prog = getProgram(baseConnection(), owner);
  const mint = mintForAsset(asset);
  const userAta = ataAddress(owner, mint);
  const tx = new Transaction();
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(owner, userAta, owner, mint)
  );
  const ix = await (prog.methods as any)
    .faucetDrip(asset)
    .accountsStrict({
      user: owner,
      config: configPda(PROGRAM_ID),
      mint,
      faucetAuth: faucetAuthPda(PROGRAM_ID),
      claimState: claimPda(owner, mint, PROGRAM_ID),
      userAta,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  tx.add(ix);
  return tx;
}

export async function buildDepositDeckTx(
  owner: PublicKey,
  tier: number,
  asset: number,
  amount: bigint
): Promise<Transaction> {
  const conn = baseConnection();
  const prog = getProgram(conn, owner);
  const cfg = await (prog.account as any).protocolConfig.fetch(configPda(PROGRAM_ID));
  const nextId = BigInt(cfg.deckCount.toString()) + 1n;
  const depositMint = mintForAsset(asset);
  const nftMint = deckNftMintPda(nextId, PROGRAM_ID);
  const vaultRole = asset === 0 ? VAULT_ROLE_VAULT_TUSD : VAULT_ROLE_VAULT_TGOLD;

  const ix = await (prog.methods as any)
    .depositDeck(tier, asset, new BN(amount.toString()))
    .accountsStrict({
      owner,
      config: configPda(PROGRAM_ID),
      oracle: oraclePda(PROGRAM_ID),
      ownerDecks: ownerDecksPda(owner, PROGRAM_ID),
      deck: deckPda(nextId, PROGRAM_ID),
      deckNftMint: nftMint,
      userNftAta: token2022AtaAddress(owner, nftMint),
      faucetAuth: faucetAuthPda(PROGRAM_ID),
      depositMint,
      userToken: ataAddress(owner, depositMint),
      vaultToken: protocolVaultPda(vaultRole, PROGRAM_ID),
      tokenProgram: TOKEN_PROGRAM_ID,
      token2022Program: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return new Transaction().add(ix);
}

export async function buildCheckpointTx(payer: PublicKey, deckId: bigint): Promise<Transaction> {
  const prog = getProgram(baseConnection(), payer);
  const ix = await (prog.methods as any)
    .checkpointYield()
    .accountsStrict({
      deck: deckPda(deckId, PROGRAM_ID),
      oracle: oraclePda(PROGRAM_ID),
      escrowState: escrowStatePda(PROGRAM_ID),
    })
    .instruction();
  return new Transaction().add(ix);
}

export async function buildSeedEscrowTx(authority: PublicKey, deckId: bigint, amount: bigint): Promise<Transaction> {
  const prog = getProgram(baseConnection(), authority);
  const ix = await (prog.methods as any)
    .seedEscrow(new BN(amount.toString()))
    .accountsStrict({
      authority,
      config: configPda(PROGRAM_ID),
      oracle: oraclePda(PROGRAM_ID),
      escrowState: escrowStatePda(PROGRAM_ID),
      deck: deckPda(deckId, PROGRAM_ID),
    })
    .instruction();
  return new Transaction().add(ix);
}

export async function buildWithdrawDeckTx(
  owner: PublicKey,
  deckId: bigint,
  exitAsset: number,
  minOut: bigint
): Promise<Transaction> {
  const conn = baseConnection();
  const prog = getProgram(conn, owner);
  const dPda = deckPda(deckId, PROGRAM_ID);
  const deck = await (prog.account as any).deckAccount.fetch(dPda);
  const vaultRole = Number(deck.asset) === 0 ? VAULT_ROLE_VAULT_TUSD : VAULT_ROLE_VAULT_TGOLD;
  const exitMint = mintForAsset(exitAsset);
  const nftMint = new PublicKey(deck.nftMint);

  const ix = await (prog.methods as any)
    .withdrawDeck(exitAsset, new BN(minOut.toString()))
    .accountsStrict({
      owner,
      config: configPda(PROGRAM_ID),
      oracle: oraclePda(PROGRAM_ID),
      escrowState: escrowStatePda(PROGRAM_ID),
      ownerDecks: ownerDecksPda(owner, PROGRAM_ID),
      deck: dPda,
      vaultAuth: vaultAuthPda(PROGRAM_ID),
      escrowAuth: escrowAuthPda(PROGRAM_ID),
      routerAuth: routerAuthPda(PROGRAM_ID),
      vaultSrc: protocolVaultPda(vaultRole, PROGRAM_ID),
      escrowTusd: protocolVaultPda(VAULT_ROLE_ESCROW_TUSD, PROGRAM_ID),
      routerTusd: protocolVaultPda(VAULT_ROLE_ROUTER_TUSD, PROGRAM_ID),
      routerTgold: protocolVaultPda(VAULT_ROLE_ROUTER_TGOLD, PROGRAM_ID),
      exitMint,
      userExitAta: ataAddress(owner, exitMint),
      deckNftMint: nftMint,
      userNftAta: token2022AtaAddress(owner, nftMint),
      tokenProgram: TOKEN_PROGRAM_ID,
      token2022Program: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return new Transaction().add(ix);
}

export async function buildAddLiquidityTx(
  user: PublicKey,
  tusdDesired: bigint,
  goldDesired: bigint,
  tusdMin: bigint,
  goldMin: bigint
): Promise<Transaction> {
  const prog = getProgram(baseConnection(), user);
  const tusd = tusdMintPda(PROGRAM_ID);
  const tgold = tgoldMintPda(PROGRAM_ID);
  const lp = lpMintPda(PROGRAM_ID);
  const tx = new Transaction();
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(user, ataAddress(user, lp), user, lp)
  );
  const ix = await (prog.methods as any)
    .addLiquidity(
      new BN(tusdDesired.toString()),
      new BN(goldDesired.toString()),
      new BN(tusdMin.toString()),
      new BN(goldMin.toString())
    )
    .accountsStrict({
      user,
      config: configPda(PROGRAM_ID),
      pool: poolPda(PROGRAM_ID),
      poolAuth: poolAuthPda(PROGRAM_ID),
      lpMint: lp,
      poolTusd: protocolVaultPda(VAULT_ROLE_POOL_TUSD, PROGRAM_ID),
      poolTgold: protocolVaultPda(VAULT_ROLE_POOL_TGOLD, PROGRAM_ID),
      poolLpLock: protocolVaultPda(VAULT_ROLE_POOL_LP_LOCK, PROGRAM_ID),
      userTusd: ataAddress(user, tusd),
      userTgold: ataAddress(user, tgold),
      userLp: ataAddress(user, lp),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  tx.add(ix);
  return tx;
}

export async function buildRemoveLiquidityTx(
  user: PublicKey,
  shares: bigint,
  tusdMin: bigint,
  goldMin: bigint
): Promise<Transaction> {
  const prog = getProgram(baseConnection(), user);
  const tusd = tusdMintPda(PROGRAM_ID);
  const tgold = tgoldMintPda(PROGRAM_ID);
  const lp = lpMintPda(PROGRAM_ID);
  const tx = new Transaction();
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(user, ataAddress(user, tusd), user, tusd),
    createAssociatedTokenAccountIdempotentInstruction(user, ataAddress(user, tgold), user, tgold)
  );
  const ix = await (prog.methods as any)
    .removeLiquidity(new BN(shares.toString()), new BN(tusdMin.toString()), new BN(goldMin.toString()))
    .accountsStrict({
      user,
      config: configPda(PROGRAM_ID),
      pool: poolPda(PROGRAM_ID),
      poolAuth: poolAuthPda(PROGRAM_ID),
      lpMint: lp,
      poolTusd: protocolVaultPda(VAULT_ROLE_POOL_TUSD, PROGRAM_ID),
      poolTgold: protocolVaultPda(VAULT_ROLE_POOL_TGOLD, PROGRAM_ID),
      poolLpLock: protocolVaultPda(VAULT_ROLE_POOL_LP_LOCK, PROGRAM_ID),
      userTusd: ataAddress(user, tusd),
      userTgold: ataAddress(user, tgold),
      userLp: ataAddress(user, lp),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  tx.add(ix);
  return tx;
}

export async function buildSwapTx(
  user: PublicKey,
  assetIn: number,
  amountIn: bigint,
  minOut: bigint
): Promise<Transaction> {
  const prog = getProgram(baseConnection(), user);
  const tusd = tusdMintPda(PROGRAM_ID);
  const tgold = tgoldMintPda(PROGRAM_ID);
  const tx = new Transaction();
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(user, ataAddress(user, tusd), user, tusd),
    createAssociatedTokenAccountIdempotentInstruction(user, ataAddress(user, tgold), user, tgold)
  );
  const ix = await (prog.methods as any)
    .swap(assetIn, new BN(amountIn.toString()), new BN(minOut.toString()))
    .accountsStrict({
      user,
      config: configPda(PROGRAM_ID),
      pool: poolPda(PROGRAM_ID),
      poolAuth: poolAuthPda(PROGRAM_ID),
      poolTusd: protocolVaultPda(VAULT_ROLE_POOL_TUSD, PROGRAM_ID),
      poolTgold: protocolVaultPda(VAULT_ROLE_POOL_TGOLD, PROGRAM_ID),
      userTusd: ataAddress(user, tusd),
      userTgold: ataAddress(user, tgold),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
  tx.add(ix);
  return tx;
}

export async function buildCreateChallengeTx(
  owner: PublicKey,
  deckId: bigint,
  expectedOpponent: PublicKey = PublicKey.default
): Promise<Transaction> {
  const conn = baseConnection();
  const prog = getProgram(conn, owner);
  const cfg = await (prog.account as any).protocolConfig.fetch(configPda(PROGRAM_ID));
  const nextId = BigInt(cfg.matchCount.toString()) + 1n;
  // Server settler + practice bot settle cleanly when commitments are open or zero-salt; commit a deterministic secret locally too.
  const useZeroCommit = true;
  const commit = useZeroCommit ? ZERO_32 : (await makeSaltCommitment()).commit;
  if (!useZeroCommit) saveMatchSalt(nextId, 0, ZERO_32);

  const ix = await (prog.methods as any)
    .createChallenge(expectedOpponent, commit)
    .accountsStrict({
      payer: owner,
      signer: owner,
      sessionToken: null,
      config: configPda(PROGRAM_ID),
      oracle: oraclePda(PROGRAM_ID),
      escrowState: escrowStatePda(PROGRAM_ID),
      deckA: deckPda(deckId, PROGRAM_ID),
      matchAccount: matchPda(nextId, PROGRAM_ID),
      matchSecret: secretPda(nextId, PROGRAM_ID),
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return new Transaction().add(ix);
}

export async function buildAcceptChallengeTx(
  owner: PublicKey,
  matchId: bigint,
  deckId: bigint,
  commitB: number[] = ZERO_32
): Promise<Transaction> {
  const conn = baseConnection();
  const prog = getProgram(conn, owner);
  const mPda = matchPda(matchId, PROGRAM_ID);
  const m = await (prog.account as any).matchAccount.fetch(mPda);
  const ix = await (prog.methods as any)
    .acceptChallenge(commitB)
    .accountsStrict({
      signer: owner,
      sessionToken: null,
      oracle: oraclePda(PROGRAM_ID),
      escrowState: escrowStatePda(PROGRAM_ID),
      deckA: deckPda(BigInt(m.deckA.toString()), PROGRAM_ID),
      deckB: deckPda(deckId, PROGRAM_ID),
      matchAccount: mPda,
      matchSecret: secretPda(matchId, PROGRAM_ID),
    })
    .instruction();
  return new Transaction().add(ix);
}

export async function buildExpireChallengeTx(payer: PublicKey, matchId: bigint): Promise<Transaction> {
  const conn = baseConnection();
  const prog = getProgram(conn, payer);
  const mPda = matchPda(matchId, PROGRAM_ID);
  const m = await (prog.account as any).matchAccount.fetch(mPda);
  const ix = await (prog.methods as any)
    .expireChallenge()
    .accountsStrict({
      escrowState: escrowStatePda(PROGRAM_ID),
      deckA: deckPda(BigInt(m.deckA.toString()), PROGRAM_ID),
      matchAccount: mPda,
    })
    .instruction();
  return new Transaction().add(ix);
}

export async function buildReclaimStuckTx(payer: PublicKey, matchId: bigint): Promise<Transaction> {
  const conn = baseConnection();
  const prog = getProgram(conn, payer);
  const mPda = matchPda(matchId, PROGRAM_ID);
  const m = await (prog.account as any).matchAccount.fetch(mPda);
  const ix = await (prog.methods as any)
    .reclaimStuckMatch()
    .accountsStrict({
      escrowState: escrowStatePda(PROGRAM_ID),
      matchAccount: mPda,
      deckA: deckPda(BigInt(m.deckA.toString()), PROGRAM_ID),
      deckB: deckPda(BigInt(m.deckB.toString()), PROGRAM_ID),
    })
    .instruction();
  return new Transaction().add(ix);
}

export async function buildDelegateMatchTx(payer: PublicKey, matchId: bigint): Promise<Transaction> {
  const prog = getProgram(baseConnection(), payer);
  const mPda = matchPda(matchId, PROGRAM_ID);
  const sPda = secretPda(matchId, PROGRAM_ID);
  const dm = delegationPdas(mPda, PROGRAM_ID);
  const ds = delegationPdas(sPda, PROGRAM_ID);
  const ix = await (prog.methods as any)
    .delegateMatch(new BN(matchId.toString()))
    .accountsStrict({
      payer,
      sessionToken: null,
      validator: TEE_VALIDATOR,
      bufferMatchAccount: dm.buffer,
      delegationRecordMatchAccount: dm.delegationRecord,
      delegationMetadataMatchAccount: dm.delegationMetadata,
      matchAccount: mPda,
      bufferMatchSecret: ds.buffer,
      delegationRecordMatchSecret: ds.delegationRecord,
      delegationMetadataMatchSecret: ds.delegationMetadata,
      matchSecret: sPda,
      ownerProgram: PROGRAM_ID,
      delegationProgram: DELEGATION_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return new Transaction().add(ix);
}

export async function buildSettleMatchTx(payer: PublicKey, matchId: bigint): Promise<Transaction> {
  const conn = baseConnection();
  const prog = getProgram(conn, payer);
  const mPda = matchPda(matchId, PROGRAM_ID);
  const m = await (prog.account as any).matchAccount.fetch(mPda);
  const ix = await (prog.methods as any)
    .settleMatch()
    .accountsStrict({
      payer,
      config: configPda(PROGRAM_ID),
      escrowState: escrowStatePda(PROGRAM_ID),
      matchAccount: mPda,
      deckA: deckPda(BigInt(m.deckA.toString()), PROGRAM_ID),
      deckB: deckPda(BigInt(m.deckB.toString()), PROGRAM_ID),
      profileA: playerPda(new PublicKey(m.playerA), PROGRAM_ID),
      profileB: playerPda(new PublicKey(m.playerB), PROGRAM_ID),
      escrowAuth: escrowAuthPda(PROGRAM_ID),
      escrowTusd: protocolVaultPda(VAULT_ROLE_ESCROW_TUSD, PROGRAM_ID),
      prizeTusd: protocolVaultPda(VAULT_ROLE_PRIZE_TUSD, PROGRAM_ID),
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return new Transaction().add(ix);
}

export {
  arenaAuthPda,
  crankSignerPda,
  DEFAULT_EPHEMERAL_QUEUE,
  EPHEMERAL_VAULT_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  MAGIC_TEE_RPC,
  PERMISSION_PROGRAM_ID,
  permissionPda,
  programIdentityPda,
  SYSVAR_SLOT_HASHES_PUBKEY,
  teeConnection,
  VRF_PROGRAM_ID,
};

// Live Devnet full protocol E2E check: faucetDrip(tUSD/tGOLD) -> addLiquidity -> swap(0 & 1) -> removeLiquidity -> depositDeck -> checkpointYield -> withdrawDeck(0 & 1).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

const require = createRequire(new URL("../app/package.json", import.meta.url));
const anchor = require("@coral-xyz/anchor");
const {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} = require("@solana/spl-token");
const { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } = require("@solana/web3.js");

const root = new URL("../", import.meta.url);
const addr = JSON.parse(readFileSync(new URL("shared/addresses.json", root), "utf8"));
if (!addr.deployed) throw new Error("Deploy on Devnet first (node scripts/deploy-devnet.mjs)");
const PROGRAM_ID = new PublicKey(addr.programId);
const idl = JSON.parse(readFileSync(new URL("shared/idl.json", root), "utf8"));
const pda = (seeds) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const u64le = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

async function main() {
  const walletPath = process.env.SOLANA_WALLET || join(homedir(), ".config", "solana", "id.json");
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(walletPath, "utf8"))));
  const conn = new Connection(addr.rpc || "https://rpc.magicblock.app/devnet", "confirmed");
  const adminProg = new anchor.Program({ ...idl, address: PROGRAM_ID.toBase58() }, new anchor.AnchorProvider(conn, new anchor.Wallet(payer), { commitment: "confirmed" }));

  const user = Keypair.generate();
  await sendAndConfirmTransaction(
    conn,
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: user.publicKey, lamports: Math.round(0.08 * LAMPORTS_PER_SOL) })
    ),
    [payer],
    { commitment: "confirmed" }
  );
  const prog = new anchor.Program({ ...idl, address: PROGRAM_ID.toBase58() }, new anchor.AnchorProvider(conn, new anchor.Wallet(user), { commitment: "confirmed" }));

  const config = new PublicKey(addr.config);
  const oracle = new PublicKey(addr.oracle);
  const escrowState = new PublicKey(addr.escrowState);
  const pool = new PublicKey(addr.pool);
  const poolAuth = pda([Buffer.from("pool_auth")]);
  const faucetAuth = pda([Buffer.from("faucet_auth")]);
  const vaultAuth = pda([Buffer.from("vault_auth")]);
  const escrowAuth = pda([Buffer.from("escrow_auth")]);
  const routerAuth = pda([Buffer.from("router_auth")]);
  const tusdMint = new PublicKey(addr.tusdMint);
  const tgoldMint = new PublicKey(addr.tgoldMint);
  const lpMint = new PublicKey(addr.lpMint);

  const uTusd = getAssociatedTokenAddressSync(tusdMint, user.publicKey);
  const uGold = getAssociatedTokenAddressSync(tgoldMint, user.publicKey);
  const uLp = getAssociatedTokenAddressSync(lpMint, user.publicKey);
  await sendAndConfirmTransaction(
    conn,
    new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(user.publicKey, uTusd, user.publicKey, tusdMint),
      createAssociatedTokenAccountIdempotentInstruction(user.publicKey, uGold, user.publicKey, tgoldMint),
      createAssociatedTokenAccountIdempotentInstruction(user.publicKey, uLp, user.publicKey, lpMint)
    ),
    [user],
    { commitment: "confirmed" }
  );

  // 1. Live faucet drips (tUSD & tGOLD)
  const txDripUsd = await prog.methods
    .faucetDrip(0)
    .accountsStrict({
      user: user.publicKey,
      config,
      mint: tusdMint,
      faucetAuth,
      claimState: pda([Buffer.from("claim"), user.publicKey.toBuffer(), tusdMint.toBuffer()]),
      userAta: uTusd,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const txDripGold = await prog.methods
    .faucetDrip(1)
    .accountsStrict({
      user: user.publicKey,
      config,
      mint: tgoldMint,
      faucetAuth,
      claimState: pda([Buffer.from("claim"), user.publicKey.toBuffer(), tgoldMint.toBuffer()]),
      userAta: uGold,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  // Give user extra tUSD + tGOLD to cover addLiquidity + both decks
  await adminProg.methods.adminMint(new anchor.BN("400000000")).accountsStrict({ authority: payer.publicKey, config, mint: tusdMint, faucetAuth, destination: uTusd, tokenProgram: TOKEN_PROGRAM_ID }).rpc();
  await adminProg.methods.adminMint(new anchor.BN("20000000")).accountsStrict({ authority: payer.publicKey, config, mint: tgoldMint, faucetAuth, destination: uGold, tokenProgram: TOKEN_PROGRAM_ID }).rpc();

  // 2. Add liquidity -> swap(0) -> swap(1) -> removeLiquidity
  const txAddLp = await prog.methods
    .addLiquidity(new anchor.BN("100000000"), new anchor.BN("5000000"), new anchor.BN(1), new anchor.BN(1))
    .accountsStrict({
      user: user.publicKey,
      config,
      pool,
      poolAuth,
      lpMint,
      poolTusd: new PublicKey(addr.poolTusd),
      poolTgold: new PublicKey(addr.poolTgold),
      poolLpLock: new PublicKey(addr.poolLpLock),
      userTusd: uTusd,
      userTgold: uGold,
      userLp: uLp,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();
  const lpBal = BigInt((await conn.getTokenAccountBalance(uLp)).value.amount);
  if (lpBal <= 0n) throw new Error("addLiquidity minted zero LP");

  const txSwapUsdToGold = await prog.methods
    .swap(0, new anchor.BN("25000000"), new anchor.BN(1))
    .accountsStrict({
      user: user.publicKey,
      config,
      pool,
      poolAuth,
      poolTusd: new PublicKey(addr.poolTusd),
      poolTgold: new PublicKey(addr.poolTgold),
      userTusd: uTusd,
      userTgold: uGold,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
  const txSwapGoldToUsd = await prog.methods
    .swap(1, new anchor.BN("500000"), new anchor.BN(1))
    .accountsStrict({
      user: user.publicKey,
      config,
      pool,
      poolAuth,
      poolTusd: new PublicKey(addr.poolTusd),
      poolTgold: new PublicKey(addr.poolTgold),
      userTusd: uTusd,
      userTgold: uGold,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();

  const txRemoveLp = await prog.methods
    .removeLiquidity(new anchor.BN((lpBal / 2n).toString()), new anchor.BN(1), new anchor.BN(1))
    .accountsStrict({
      user: user.publicKey,
      config,
      pool,
      poolAuth,
      lpMint,
      poolTusd: new PublicKey(addr.poolTusd),
      poolTgold: new PublicKey(addr.poolTgold),
      poolLpLock: new PublicKey(addr.poolLpLock),
      userTusd: uTusd,
      userTgold: uGold,
      userLp: uLp,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  // 3. Deposit two decks, checkpoint yield, and withdraw same-asset (0) + cross-asset (1)
  const ownerDecks = pda([Buffer.from("owner_decks"), user.publicKey.toBuffer()]);
  const depositOne = async (tier) => {
    const deckId = BigInt((await adminProg.account.protocolConfig.fetch(config)).deckCount.toString()) + 1n;
    const deck = pda([Buffer.from("deck"), u64le(deckId)]);
    const nft = pda([Buffer.from("deck_nft"), u64le(deckId)]);
    const userNftAta = getAssociatedTokenAddressSync(nft, user.publicKey, false, TOKEN_2022_PROGRAM_ID);
    const txDep = await prog.methods
      .depositDeck(tier, 0, new anchor.BN("50000000"))
      .accountsStrict({
        owner: user.publicKey,
        config,
        oracle,
        ownerDecks,
        deck,
        deckNftMint: nft,
        userNftAta,
        faucetAuth,
        depositMint: tusdMint,
        userToken: uTusd,
        vaultToken: new PublicKey(addr.vaultTusd),
        tokenProgram: TOKEN_PROGRAM_ID,
        token2022Program: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    return { deckId, deck, nft, userNftAta, txDep };
  };

  const d0 = await depositOne(0);
  const txCheckpoint = await prog.methods
    .checkpointYield()
    .accountsStrict({ deck: d0.deck, oracle, escrowState })
    .rpc();
  const txWithdrawSame = await prog.methods
    .withdrawDeck(0, new anchor.BN(1))
    .accountsStrict({
      owner: user.publicKey,
      config,
      oracle,
      escrowState,
      ownerDecks,
      deck: d0.deck,
      vaultAuth,
      escrowAuth,
      routerAuth,
      vaultSrc: new PublicKey(addr.vaultTusd),
      escrowTusd: new PublicKey(addr.escrowTusd),
      routerTusd: new PublicKey(addr.routerTusd),
      routerTgold: new PublicKey(addr.routerTgold),
      exitMint: tusdMint,
      userExitAta: uTusd,
      deckNftMint: d0.nft,
      userNftAta: d0.userNftAta,
      tokenProgram: TOKEN_PROGRAM_ID,
      token2022Program: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  const d1 = await depositOne(1);
  const goldBeforeCross = BigInt((await conn.getTokenAccountBalance(uGold)).value.amount);
  const txWithdrawCross = await prog.methods
    .withdrawDeck(1, new anchor.BN(1))
    .accountsStrict({
      owner: user.publicKey,
      config,
      oracle,
      escrowState,
      ownerDecks,
      deck: d1.deck,
      vaultAuth,
      escrowAuth,
      routerAuth,
      vaultSrc: new PublicKey(addr.vaultTusd),
      escrowTusd: new PublicKey(addr.escrowTusd),
      routerTusd: new PublicKey(addr.routerTusd),
      routerTgold: new PublicKey(addr.routerTgold),
      exitMint: tgoldMint,
      userExitAta: uGold,
      deckNftMint: d1.nft,
      userNftAta: d1.userNftAta,
      tokenProgram: TOKEN_PROGRAM_ID,
      token2022Program: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();
  const goldAfterCross = BigInt((await conn.getTokenAccountBalance(uGold)).value.amount);
  if (goldAfterCross <= goldBeforeCross) throw new Error("Cross-asset withdraw tUSD -> tGOLD did not increase tGOLD balance");

  const receipt = {
    result: "PASS",
    cluster: "devnet",
    programId: PROGRAM_ID.toBase58(),
    timestamp: new Date().toISOString(),
    txs: {
      txDripUsd,
      txDripGold,
      txAddLp,
      txSwapUsdToGold,
      txSwapGoldToUsd,
      txRemoveLp,
      txCheckpoint,
      txWithdrawSame,
      txWithdrawCross,
    },
    crossWithdrawTgoldReceived: (goldAfterCross - goldBeforeCross).toString(),
  };
  mkdirSync(new URL("test-results", root), { recursive: true });
  writeFileSync(new URL("test-results/e2e-lp.json", root), JSON.stringify(receipt, null, 2) + "\n");
  console.log("LIVE DEVNET E2E LP & WITHDRAW PASS:", JSON.stringify(receipt, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

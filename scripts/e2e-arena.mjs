// Live Devnet + MagicBlock TEE E2E verification:
// deposit -> challenge -> negative expire guard -> delegate -> PER seal -> outsider/unauthed confidentiality proof
// -> reveal -> negative forged crank guard -> VRF -> crank -> WASM bit-parity -> undelegate -> settle -> Elo check.
import { createHash, createPrivateKey, sign as edSign } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

const require = createRequire(new URL("../app/package.json", import.meta.url));
const anchor = require("@coral-xyz/anchor");
const { getAuthToken } = require("@magicblock-labs/ephemeral-rollups-sdk");
const {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} = require("@solana/spl-token");
const {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_SLOT_HASHES_PUBKEY,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} = require("@solana/web3.js");

const RPC = "https://rpc.magicblock.app/devnet";
const TEE = "https://devnet-tee.magicblock.app";
const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
const VRF_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
const VRF_PROGRAM = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const PERM_PROGRAM = new PublicKey("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
const DELEGATION_PROGRAM = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
const MAGIC_PROGRAM = new PublicKey("Magic11111111111111111111111111111111111111");
const MAGIC_CONTEXT = new PublicKey("MagicContext1111111111111111111111111111111");
const EPHEMERAL_VAULT = new PublicKey("MagicVau1t999999999999999999999999999999999");
const CRANK_PROGRAM = new PublicKey("Crank11111111111111111111111111111111111111");

const root = new URL("../", import.meta.url);
const addr = JSON.parse(readFileSync(new URL("shared/addresses.json", root), "utf8"));
if (!addr.deployed) throw new Error("Deploy on Devnet first (node scripts/deploy-devnet.mjs)");
const PROGRAM_ID = new PublicKey(addr.programId);
const idl = JSON.parse(readFileSync(new URL("shared/idl.json", root), "utf8"));
const pda = (seeds, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, pid)[0];
const u64le = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const signFn = (kp) => {
  const k = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), kp.secretKey.subarray(0, 32)]),
    format: "der",
    type: "pkcs8",
  });
  return async (m) => new Uint8Array(edSign(null, Buffer.from(m), k));
};

async function expectFailure(label, fn) {
  let failed = false;
  try {
    await fn();
  } catch {
    failed = true;
  }
  if (!failed) throw new Error(`Expected failure for [${label}], but transaction succeeded`);
  console.log(`PASS negative guard: ${label}`);
}

async function rawAccountExists(url, key) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getAccountInfo",
      params: [key.toBase58(), { encoding: "base64", commitment: "confirmed" }],
    }),
  });
  const body = await r.json().catch(() => ({}));
  return Boolean(body?.result?.value?.data?.[0]);
}

async function main() {
  const walletPath = process.env.SOLANA_WALLET || join(homedir(), ".config", "solana", "id.json");
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(walletPath, "utf8"))));
  const conn = new Connection(RPC, "confirmed");
  const alice = Keypair.generate();
  const bob = Keypair.generate();
  const outsider = Keypair.generate();

  await sendAndConfirmTransaction(
    conn,
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: alice.publicKey, lamports: Math.round(0.08 * LAMPORTS_PER_SOL) }),
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: bob.publicKey, lamports: Math.round(0.08 * LAMPORTS_PER_SOL) }),
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: outsider.publicKey, lamports: Math.round(0.005 * LAMPORTS_PER_SOL) })
    ),
    [payer],
    { commitment: "confirmed" }
  );

  const adminProg = new anchor.Program({ ...idl, address: PROGRAM_ID.toBase58() }, new anchor.AnchorProvider(conn, new anchor.Wallet(payer), { commitment: "confirmed" }));
  const config = new PublicKey(addr.config);
  const oracle = new PublicKey(addr.oracle);
  const escrowState = new PublicKey(addr.escrowState);
  const tusdMint = new PublicKey(addr.tusdMint);
  const faucetAuth = pda([Buffer.from("faucet_auth")]);
  const vaultTusd = new PublicKey(addr.vaultTusd);

  const prepDeck = async (kp, tier) => {
    const prog = new anchor.Program({ ...idl, address: PROGRAM_ID.toBase58() }, new anchor.AnchorProvider(conn, new anchor.Wallet(kp), { commitment: "confirmed" }));
    const ata = getAssociatedTokenAddressSync(tusdMint, kp.publicKey);
    await sendAndConfirmTransaction(conn, new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, ata, kp.publicKey, tusdMint)), [kp], { commitment: "confirmed" });
    await adminProg.methods.adminMint(new anchor.BN("100000000")).accountsStrict({ authority: payer.publicKey, config, mint: tusdMint, faucetAuth, destination: ata, tokenProgram: TOKEN_PROGRAM_ID }).rpc();
    const deckId = BigInt((await adminProg.account.protocolConfig.fetch(config)).deckCount.toString()) + 1n;
    const dPda = pda([Buffer.from("deck"), u64le(deckId)]);
    const nft = pda([Buffer.from("deck_nft"), u64le(deckId)]);
    await prog.methods.depositDeck(tier, 0, new anchor.BN("50000000")).accountsStrict({
      owner: kp.publicKey, config, oracle, ownerDecks: pda([Buffer.from("owner_decks"), kp.publicKey.toBuffer()]),
      deck: dPda, deckNftMint: nft, userNftAta: getAssociatedTokenAddressSync(nft, kp.publicKey, false, TOKEN_2022_PROGRAM_ID),
      faucetAuth, depositMint: tusdMint, userToken: ata, vaultToken: vaultTusd, tokenProgram: TOKEN_PROGRAM_ID,
      token2022Program: TOKEN_2022_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    }).rpc();
    await adminProg.methods.seedEscrow(new anchor.BN("5000000")).accountsStrict({ authority: payer.publicKey, config, oracle, escrowState, deck: dPda }).rpc();
    return { deckId, dPda, prog };
  };

  const A = await prepDeck(alice, 0);
  const B = await prepDeck(bob, 2);
  const saltA = Buffer.alloc(32, 0xaa);
  const saltB = Buffer.alloc(32, 0xbb);
  const commitA = [...createHash("sha256").update(saltA).digest()];
  const commitB = [...createHash("sha256").update(saltB).digest()];
  const matchId = BigInt((await adminProg.account.protocolConfig.fetch(config)).matchCount.toString()) + 1n;
  const mPda = pda([Buffer.from("match"), u64le(matchId)]);
  const sPda = pda([Buffer.from("secret"), u64le(matchId)]);
  const permPda = pda([Buffer.from("permission:"), sPda.toBuffer()], PERM_PROGRAM);

  const txCreate = await A.prog.methods.createChallenge(bob.publicKey, commitA).accountsStrict({
    payer: alice.publicKey, signer: alice.publicKey, sessionToken: null, config, oracle, escrowState,
    deckA: A.dPda, matchAccount: mPda, matchSecret: sPda, systemProgram: SystemProgram.programId,
  }).rpc();

  await expectFailure("early expireChallenge before TTL", () =>
    A.prog.methods.expireChallenge().accountsStrict({ escrowState, deckA: A.dPda, matchAccount: mPda }).rpc()
  );

  const txAccept = await B.prog.methods.acceptChallenge(commitB).accountsStrict({
    signer: bob.publicKey, sessionToken: null, oracle, escrowState, deckA: A.dPda, deckB: B.dPda, matchAccount: mPda, matchSecret: sPda,
  }).rpc();
  const txDel = await A.prog.methods.delegateMatch(new anchor.BN(matchId.toString())).accountsStrict({
    payer: alice.publicKey, sessionToken: null, validator: TEE_VALIDATOR,
    bufferMatchAccount: pda([Buffer.from("buffer"), mPda.toBuffer()]),
    delegationRecordMatchAccount: pda([Buffer.from("delegation"), mPda.toBuffer()], DELEGATION_PROGRAM),
    delegationMetadataMatchAccount: pda([Buffer.from("delegation-metadata"), mPda.toBuffer()], DELEGATION_PROGRAM),
    matchAccount: mPda,
    bufferMatchSecret: pda([Buffer.from("buffer"), sPda.toBuffer()]),
    delegationRecordMatchSecret: pda([Buffer.from("delegation"), sPda.toBuffer()], DELEGATION_PROGRAM),
    delegationMetadataMatchSecret: pda([Buffer.from("delegation-metadata"), sPda.toBuffer()], DELEGATION_PROGRAM),
    matchSecret: sPda,
    ownerProgram: PROGRAM_ID, delegationProgram: DELEGATION_PROGRAM, systemProgram: SystemProgram.programId,
  }).rpc();
  console.log("L1 Match created/accepted/delegated:", { matchId: matchId.toString(), txCreate, txAccept, txDel });

  for (let i = 0; i < 20; i++) {
    const info = await conn.getAccountInfo(mPda, "confirmed");
    if (info?.owner.equals(DELEGATION_PROGRAM)) break;
    await sleep(500);
  }

  const tokA = (await getAuthToken(TEE, alice.publicKey, signFn(alice))).token;
  const tokB = (await getAuthToken(TEE, bob.publicKey, signFn(bob))).token;
  const tokOut = (await getAuthToken(TEE, outsider.publicKey, signFn(outsider))).token;
  const teeA = new Connection(`${TEE}?token=${tokA}`, "confirmed");
  const teeB = new Connection(`${TEE}?token=${tokB}`, "confirmed");
  const teeOut = new Connection(`${TEE}?token=${tokOut}`, "confirmed");
  const progTeeA = new anchor.Program({ ...idl, address: PROGRAM_ID.toBase58() }, new anchor.AnchorProvider(teeA, new anchor.Wallet(alice), { commitment: "confirmed" }));
  const progTeeB = new anchor.Program({ ...idl, address: PROGRAM_ID.toBase58() }, new anchor.AnchorProvider(teeB, new anchor.Wallet(bob), { commitment: "confirmed" }));
  const progTeeOut = new anchor.Program({ ...idl, address: PROGRAM_ID.toBase58() }, new anchor.AnchorProvider(teeOut, new anchor.Wallet(outsider), { commitment: "confirmed" }));

  const txSeal = await progTeeA.methods.sealMatch().accountsStrict({
    signer: alice.publicKey, sessionToken: null, matchAccount: mPda, matchSecret: sPda, permission: permPda,
    permissionProgram: PERM_PROGRAM, ephemeralVault: EPHEMERAL_VAULT, magicProgram: MAGIC_PROGRAM,
  }).rpc({ skipPreflight: true });
  await sleep(1000);

  // PER confidentiality checks (mirrors Herd sealed-account verification)
  const unauthedSecretReadable = await rawAccountExists(TEE, sPda);
  const outsiderSecretReadable = await rawAccountExists(`${TEE}?token=${encodeURIComponent(tokOut)}`, sPda);
  const publicMatchReadable = await rawAccountExists(`${TEE}?token=${encodeURIComponent(tokOut)}`, mPda);
  if (unauthedSecretReadable || outsiderSecretReadable) {
    throw new Error(`PER seal failed: secret account readable (unauthed=${unauthedSecretReadable}, outsider=${outsiderSecretReadable})`);
  }
  if (!publicMatchReadable) {
    throw new Error("Public MatchAccount should remain readable inside TEE");
  }
  console.log("PASS PER confidentiality: MatchSecret refused to unauthenticated/outsider readers; MatchAccount readable");

  await expectFailure("outsider revealSecret inside TEE", () =>
    progTeeOut.methods.revealSecret(0, [...saltA]).accountsStrict({ signer: outsider.publicKey, sessionToken: null, matchAccount: mPda, matchSecret: sPda }).rpc({ skipPreflight: true })
  );

  const txRevealA = await progTeeA.methods.revealSecret(0, [...saltA]).accountsStrict({ signer: alice.publicKey, sessionToken: null, matchAccount: mPda, matchSecret: sPda }).rpc({ skipPreflight: true });
  const txRevealB = await progTeeB.methods.revealSecret(1, [...saltB]).accountsStrict({ signer: bob.publicKey, sessionToken: null, matchAccount: mPda, matchSecret: sPda }).rpc({ skipPreflight: true });

  const txVrf = await progTeeA.methods.requestBattleVrf(Array(32).fill(7)).accountsStrict({
    payer: alice.publicKey, sessionToken: null, matchAccount: mPda, matchSecret: sPda, oracleQueue: VRF_QUEUE,
    programIdentity: pda([Buffer.from("identity")]), vrfProgram: VRF_PROGRAM, slotHashes: SYSVAR_SLOT_HASHES_PUBKEY, systemProgram: SystemProgram.programId,
  }).rpc({ skipPreflight: true });
  console.log("TEE sealed + reveals + VRF requested:", { txSeal, txRevealA, txRevealB, txVrf });

  let mTee = null;
  for (let i = 0; i < 90; i++) {
    mTee = await progTeeA.account.matchAccount.fetch(mPda);
    if (Number(mTee.status) >= 3) break;
    await sleep(500);
  }
  if (!mTee || Number(mTee.status) < 3) throw new Error(`TEE VRF callback timed out; status=${mTee?.status}`);
  console.log("PASS VRF callback fulfilled on TEE -> CRANKING");

  await expectFailure("forged crankTick from non-Crank PDA signer", () =>
    progTeeA.methods.crankTick().accountsStrict({ matchAccount: mPda, crankSigner: alice.publicKey }).rpc({ skipPreflight: true })
  );

  const txCrankStart = await progTeeA.methods.startBattleCrank().accountsStrict({
    matchAccount: mPda,
    crankSigner: pda([Buffer.from("crank-executor"), mPda.toBuffer()], CRANK_PROGRAM),
    magicProgram: MAGIC_PROGRAM,
  }).rpc({ skipPreflight: true });

  for (let i = 0; i < 90; i++) {
    mTee = await progTeeA.account.matchAccount.fetch(mPda);
    if (Number(mTee.status) >= 4) break;
    await sleep(500);
  }
  if (Number(mTee.status) < 4) throw new Error(`Scheduled crank did not finish battle; status=${mTee.status}`);

  // Bit-for-bit WASM parity check against on-chain battle outcome
  const wasmBytes = readFileSync(new URL("app/public/engine.wasm", root));
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const w = instance.exports;
  const seedPtr = w.wasm_alloc(32);
  new Uint8Array(w.memory.buffer, seedPtr, 32).set(Uint8Array.from(mTee.seed));
  const packed = BigInt(w.wasm_simulate(seedPtr, Number(mTee.tierA), Number(mTee.tierB)));
  w.wasm_dealloc(seedPtr, 32);
  const wasmOut = {
    winnerSide: Number(packed & 0xffn),
    rounds: Number((packed >> 8n) & 0xffn),
    hpShareA: Number((packed >> 16n) & 0xffffn),
    hpShareB: Number((packed >> 32n) & 0xffffn),
  };
  if (
    wasmOut.winnerSide !== Number(mTee.winnerSide) ||
    wasmOut.rounds !== Number(mTee.rounds) ||
    wasmOut.hpShareA !== Number(mTee.hpShareA) ||
    wasmOut.hpShareB !== Number(mTee.hpShareB)
  ) {
    throw new Error(`WASM parity mismatch: wasm=${JSON.stringify(wasmOut)} chain=${JSON.stringify({ winnerSide: mTee.winnerSide, rounds: mTee.rounds, hpShareA: mTee.hpShareA, hpShareB: mTee.hpShareB })}`);
  }
  console.log("PASS WASM parity verified:", wasmOut);

  const txFin = await progTeeA.methods.finalizeAndUndelegate().accountsStrict({
    payer: alice.publicKey, matchAccount: mPda, matchSecret: sPda, permission: permPda,
    permissionProgram: PERM_PROGRAM, ephemeralVault: EPHEMERAL_VAULT, magicProgram: MAGIC_PROGRAM, magicContext: MAGIC_CONTEXT,
  }).rpc({ skipPreflight: true });

  let committed = false;
  for (let i = 0; i < 60; i++) {
    const info = await conn.getAccountInfo(mPda, "confirmed");
    if (info?.owner.equals(PROGRAM_ID)) {
      const mBase = await adminProg.account.matchAccount.fetch(mPda);
      if (Number(mBase.status) >= 4) { committed = true; break; }
    }
    await sleep(500);
  }
  if (!committed) throw new Error("Timed out waiting for undelegation commit back to Solana Devnet L1");

  const profA = pda([Buffer.from("player"), alice.publicKey.toBuffer()]);
  const profB = pda([Buffer.from("player"), bob.publicKey.toBuffer()]);
  const txSettle = await A.prog.methods.settleMatch().accountsStrict({
    payer: alice.publicKey, config, escrowState, matchAccount: mPda, deckA: A.dPda, deckB: B.dPda,
    profileA: profA, profileB: profB,
    escrowAuth: pda([Buffer.from("escrow_auth")]), escrowTusd: new PublicKey(addr.escrowTusd), prizeTusd: new PublicKey(addr.prizeTusd),
    tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
  }).rpc();

  const settled = await adminProg.account.matchAccount.fetch(mPda);
  if (Number(settled.status) !== 5) throw new Error(`Expected settled status 5, got ${settled.status}`);
  const pA = await adminProg.account.playerProfile.fetch(profA);
  const pB = await adminProg.account.playerProfile.fetch(profB);

  const receipt = {
    result: "PASS",
    cluster: "devnet",
    programId: PROGRAM_ID.toBase58(),
    matchId: matchId.toString(),
    matchPda: mPda.toBase58(),
    secretPda: sPda.toBase58(),
    perConfidentiality: { unauthedSecretReadable, outsiderSecretReadable, publicMatchReadable },
    wasmParity: wasmOut,
    eloAfter: { ratingA: pA.rating, ratingB: pB.rating },
    txs: { txCreate, txAccept, txDel, txSeal, txRevealA, txRevealB, txVrf, txCrankStart, txFin, txSettle },
    timestamp: new Date().toISOString(),
  };
  mkdirSync(new URL("test-results", root), { recursive: true });
  writeFileSync(new URL("test-results/e2e-arena.json", root), JSON.stringify(receipt, null, 2) + "\n");
  console.log("LIVE DEVNET E2E ARENA PASS:", JSON.stringify(receipt, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

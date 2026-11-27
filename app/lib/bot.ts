// Server-side Solana + MagicBlock bot: reads local CLI keypair (~/.config/solana/id.json) with zero .env files.
// Handles Devnet practice bot decks, MagicBlock PER (TEE + VRF + Crank -> Finalize -> L1 Settle), and gas starter drips.
import { createPrivateKey, randomBytes, sign as edSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AnchorProvider, BN, Program } from "@coral-xyz/anchor";
import { getAuthToken } from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_SLOT_HASHES_PUBKEY,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import addressesJson from "./shared/addresses.json";
import idlJson from "./shared/idl.json";

export const SOLANA_RPC = "https://rpc.magicblock.app/devnet";
export const MAGIC_TEE_RPC = "https://devnet-tee.magicblock.app";
export const PROGRAM_ID = new PublicKey((addressesJson as any).programId);
export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
export const DEFAULT_EPHEMERAL_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
export const DELEGATION_PROGRAM_ID = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
export const MAGIC_PROGRAM_ID = new PublicKey("Magic11111111111111111111111111111111111111");
export const MAGIC_CONTEXT_ID = new PublicKey("MagicContext1111111111111111111111111111111");
export const PERMISSION_PROGRAM_ID = new PublicKey("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
export const EPHEMERAL_VAULT_ID = new PublicKey("MagicVau1t999999999999999999999999999999999");
export const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
export const CRANK_PROGRAM_ID = new PublicKey("Crank11111111111111111111111111111111111111");

const ZERO_32 = Array(32).fill(0);
const pda = (seeds: (Buffer | Uint8Array)[], pid = PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, pid)[0];
const u64le = (n: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let cachedBot: Keypair | null | undefined;
export function botKeypair(): Keypair | null {
  if (cachedBot !== undefined) return cachedBot;
  const envSecret = process.env.SOLANA_SECRET_KEY?.trim();
  if (envSecret) {
    try {
      const secret = Uint8Array.from(JSON.parse(envSecret) as number[]);
      cachedBot = Keypair.fromSecretKey(secret);
      return cachedBot;
    } catch {}
  }
  try {
    const keyPath = process.env.SOLANA_WALLET || join(homedir(), ".config", "solana", "id.json");
    const secret = Uint8Array.from(JSON.parse(readFileSync(keyPath, "utf8")) as number[]);
    cachedBot = Keypair.fromSecretKey(secret);
    return cachedBot;
  } catch {
    cachedBot = null;
    return null;
  }
}

export function botAddress(): string | null {
  return botKeypair()?.publicKey.toBase58() ?? null;
}

export const baseConn = () => new Connection(SOLANA_RPC, "confirmed");

export function programFor(conn: Connection, kp: Keypair) {
  const wallet = {
    publicKey: kp.publicKey,
    signTransaction: async <T extends Transaction>(tx: T) => tx,
    signAllTransactions: async <T extends Transaction>(txs: T[]) => txs,
  } as any;
  const provider = new AnchorProvider(conn, wallet, { commitment: "confirmed" });
  return new Program({ ...(idlJson as any), address: PROGRAM_ID.toBase58() }, provider);
}

export async function sendAndPollTx(conn: Connection, kp: Keypair, tx: Transaction, isTee = false): Promise<string> {
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  tx.feePayer = kp.publicKey;
  tx.recentBlockhash = blockhash;
  tx.sign(kp);
  const raw = tx.serialize();
  const sig = await conn.sendRawTransaction(raw, { skipPreflight: isTee, maxRetries: 3 });
  const deadline = Date.now() + 35_000;
  const interval = isTee ? 150 : 350;
  while (Date.now() < deadline) {
    let st: any = null;
    try {
      st = (await conn.getSignatureStatuses([sig])).value[0];
    } catch {}
    if (st?.err) throw new Error(`Tx ${sig} failed: ${JSON.stringify(st.err)}`);
    if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") return sig;
    await sleep(interval);
  }
  throw new Error(`Tx ${sig} confirmation timed out`);
}

function edSignFn(kp: Keypair) {
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), kp.secretKey.subarray(0, 32)]),
    format: "der",
    type: "pkcs8",
  });
  return async (msg: Uint8Array) => new Uint8Array(edSign(null, Buffer.from(msg), key));
}

let cachedTeeAuth: { pubkey: string; token: string; expiresAt: number } | null = null;
async function getBotTeeToken(bot: Keypair): Promise<string> {
  const pk = bot.publicKey.toBase58();
  if (cachedTeeAuth && cachedTeeAuth.pubkey === pk && cachedTeeAuth.expiresAt > Date.now() + 60_000) {
    return cachedTeeAuth.token;
  }
  const auth = await getAuthToken(MAGIC_TEE_RPC, bot.publicKey, edSignFn(bot));
  cachedTeeAuth = { pubkey: pk, token: auth.token, expiresAt: auth.expiresAt };
  return auth.token;
}

// One bot wallet sends transactions sequentially with timeout + per-match deduplication so one stuck call never wedges the queue.
let queue: Promise<unknown> = Promise.resolve();
export function withBot<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        job(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Practice bot request timed out; retrying…")), 35_000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

const inFlightMatches = new Map<string, Promise<{ status: number; needsPlayerSignature?: boolean }>>();
export function resolveMatchQueued(
  id: bigint,
  bot: Keypair,
  options: { acceptIfOpen?: boolean } = {}
): Promise<{ status: number; needsPlayerSignature?: boolean }> {
  const key = `${id.toString()}:${options.acceptIfOpen ? "p" : "s"}`;
  const existing = inFlightMatches.get(key);
  if (existing) return existing;
  const p = withBot(() => resolveWithBot(id, bot, options)).finally(() => {
    if (inFlightMatches.get(key) === p) inFlightMatches.delete(key);
  });
  inFlightMatches.set(key, p);
  return p;
}

export async function ensureBotDeck(conn: Connection, bot: Keypair): Promise<bigint> {
  const prog = programFor(conn, bot);
  const config = new PublicKey((addressesJson as any).config);
  const oracle = new PublicKey((addressesJson as any).oracle);
  const ownerDecks = pda([Buffer.from("owner_decks"), bot.publicKey.toBuffer()]);

  try {
    const od = await (prog.account as any).ownerDecks.fetchNullable(ownerDecks);
    const ids: bigint[] = od ? (od.deckIds as any[]).map((x) => BigInt(x.toString())).filter((x) => x > 0n) : [];
    for (const id of ids) {
      const d = await (prog.account as any).deckAccount.fetchNullable(pda([Buffer.from("deck"), u64le(id)]));
      if (d && !d.retired && BigInt(d.activeMatch.toString()) === 0n && BigInt(d.locked.toString()) === 0n) {
        return id;
      }
    }
  } catch {}

  const tusdMint = new PublicKey((addressesJson as any).tusdMint);
  const faucetAuth = pda([Buffer.from("faucet_auth")]);
  const vaultTusd = new PublicKey((addressesJson as any).vaultTusd);
  const ata = getAssociatedTokenAddressSync(tusdMint, bot.publicKey);
  const setupTx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(bot.publicKey, ata, bot.publicKey, tusdMint)
  );
  const cfg = await (prog.account as any).protocolConfig.fetch(config);
  if (new PublicKey(cfg.authority).equals(bot.publicKey)) {
    setupTx.add(
      await (prog.methods as any)
        .adminMint(new BN("20000000"))
        .accountsStrict({
          authority: bot.publicKey,
          config,
          mint: tusdMint,
          faucetAuth,
          destination: ata,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .instruction()
    );
  } else {
    setupTx.add(
      await (prog.methods as any)
        .faucetDrip(0)
        .accountsStrict({
          user: bot.publicKey,
          config,
          mint: tusdMint,
          faucetAuth,
          claimState: pda([Buffer.from("claim"), bot.publicKey.toBuffer(), tusdMint.toBuffer()]),
          userAta: ata,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction()
    );
  }
  await sendAndPollTx(conn, bot, setupTx);

  const deckId = BigInt((await (prog.account as any).protocolConfig.fetch(config)).deckCount.toString()) + 1n;
  const dPda = pda([Buffer.from("deck"), u64le(deckId)]);
  const nft = pda([Buffer.from("deck_nft"), u64le(deckId)]);
  const mintIx = await (prog.methods as any)
    .depositDeck(1, 0, new BN("10000000"))
    .accountsStrict({
      owner: bot.publicKey,
      config,
      oracle,
      ownerDecks,
      deck: dPda,
      deckNftMint: nft,
      userNftAta: getAssociatedTokenAddressSync(nft, bot.publicKey, false, TOKEN_2022_PROGRAM_ID),
      faucetAuth,
      depositMint: tusdMint,
      userToken: ata,
      vaultToken: vaultTusd,
      tokenProgram: TOKEN_PROGRAM_ID,
      token2022Program: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  await sendAndPollTx(conn, bot, new Transaction().add(mintIx));
  return deckId;
}

/**
 * Advances a Solana + MagicBlock match through Accept -> Delegate -> TEE Seal & VRF -> Crank -> Undelegate -> L1 Settle.
 * If the match requires player A/B signature at status=1 (human vs human), returns `needsPlayerSignature: true`.
 */
export async function resolveWithBot(
  id: bigint,
  bot: Keypair,
  options: { acceptIfOpen?: boolean } = {}
): Promise<{ status: number; needsPlayerSignature?: boolean }> {
  const conn = baseConn();
  const l1Prog = programFor(conn, bot);
  const config = new PublicKey((addressesJson as any).config);
  const oracle = new PublicKey((addressesJson as any).oracle);
  const escrowState = new PublicKey((addressesJson as any).escrowState);
  const escrowTusd = new PublicKey((addressesJson as any).escrowTusd);
  const prizeTusd = new PublicKey((addressesJson as any).prizeTusd);
  const mPda = pda([Buffer.from("match"), u64le(id)]);
  const sPda = pda([Buffer.from("secret"), u64le(id)]);
  const permPda = pda([Buffer.from("permission:"), sPda.toBuffer()], PERMISSION_PROGRAM_ID);

  let info = await conn.getAccountInfo(mPda, "confirmed");
  if (!info) throw new Error(`Match #${id} not found.`);

  if (info.owner.equals(PROGRAM_ID)) {
    const m = await (l1Prog.account as any).matchAccount.fetch(mPda);
    const st = Number(m.status);
    if (st >= 5) return { status: st };

    if (st === 0) {
      if (!options.acceptIfOpen) return { status: 0, needsPlayerSignature: true };
      const exp = new PublicKey(m.expectedOpponent);
      if (!exp.equals(PublicKey.default) && !exp.equals(bot.publicKey)) {
        throw new Error("This match is not a practice match.");
      }
      const deckB = await ensureBotDeck(conn, bot);
      const acceptIx = await (l1Prog.methods as any)
        .acceptChallenge(ZERO_32)
        .accountsStrict({
          signer: bot.publicKey,
          sessionToken: null,
          oracle,
          escrowState,
          deckA: pda([Buffer.from("deck"), u64le(BigInt(m.deckA.toString()))]),
          deckB: pda([Buffer.from("deck"), u64le(deckB)]),
          matchAccount: mPda,
          matchSecret: sPda,
        })
        .instruction();
      await sendAndPollTx(conn, bot, new Transaction().add(acceptIx));
    }

    const mAfterAccept = await (l1Prog.account as any).matchAccount.fetch(mPda);
    const stAfter = Number(mAfterAccept.status);
    const pA = new PublicKey(mAfterAccept.playerA);
    const pB = new PublicKey(mAfterAccept.playerB);
    const botIsParticipant = pA.equals(bot.publicKey) || pB.equals(bot.publicKey);

    if (stAfter === 1) {
      if (!botIsParticipant) return { status: 1, needsPlayerSignature: true };
      const delIx = await (l1Prog.methods as any)
        .delegateMatch(new BN(id.toString()))
        .accountsStrict({
          payer: bot.publicKey,
          sessionToken: null,
          validator: TEE_VALIDATOR,
          bufferMatchAccount: pda([Buffer.from("buffer"), mPda.toBuffer()]),
          delegationRecordMatchAccount: pda([Buffer.from("delegation"), mPda.toBuffer()], DELEGATION_PROGRAM_ID),
          delegationMetadataMatchAccount: pda(
            [Buffer.from("delegation-metadata"), mPda.toBuffer()],
            DELEGATION_PROGRAM_ID
          ),
          matchAccount: mPda,
          bufferMatchSecret: pda([Buffer.from("buffer"), sPda.toBuffer()]),
          delegationRecordMatchSecret: pda([Buffer.from("delegation"), sPda.toBuffer()], DELEGATION_PROGRAM_ID),
          delegationMetadataMatchSecret: pda(
            [Buffer.from("delegation-metadata"), sPda.toBuffer()],
            DELEGATION_PROGRAM_ID
          ),
          matchSecret: sPda,
          ownerProgram: PROGRAM_ID,
          delegationProgram: DELEGATION_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction();
      await sendAndPollTx(conn, bot, new Transaction().add(delIx));
      for (let i = 0; i < 25; i++) {
        info = await conn.getAccountInfo(mPda, "confirmed");
        if (info?.owner.equals(DELEGATION_PROGRAM_ID)) break;
        await sleep(200);
      }
    }
  }

  info = await conn.getAccountInfo(mPda, "confirmed");
  if (info?.owner.equals(DELEGATION_PROGRAM_ID)) {
    let tok = await getBotTeeToken(bot);
    let teeConn = new Connection(`${MAGIC_TEE_RPC}?token=${encodeURIComponent(tok)}`, "confirmed");
    let teeProg = programFor(teeConn, bot);

    let mTee: any = null;
    for (let i = 0; i < 15; i++) {
      try {
        mTee = await (teeProg.account as any).matchAccount.fetchNullable(mPda);
        if (mTee) break;
      } catch (e: any) {
        if (i === 0 && /401|403|unauthorized|token/i.test(String(e?.message ?? ""))) {
          cachedTeeAuth = null;
          tok = await getBotTeeToken(bot);
          teeConn = new Connection(`${MAGIC_TEE_RPC}?token=${encodeURIComponent(tok)}`, "confirmed");
          teeProg = programFor(teeConn, bot);
        }
      }
      await sleep(200);
    }
    if (!mTee) throw new Error("MagicBlock TEE is still syncing match state…");

    const botIsParticipant =
      new PublicKey(mTee.playerA).equals(bot.publicKey) || new PublicKey(mTee.playerB).equals(bot.publicKey);
    let stTee = Number(mTee.status);

    if (stTee === 1) {
      if (!botIsParticipant) return { status: 1, needsPlayerSignature: true };
      const sec = await (teeProg.account as any).matchSecret.fetchNullable(sPda).catch(() => null);
      if (!sec || !sec.sealed) {
        const sealTx = new Transaction().add(
          await (teeProg.methods as any)
            .sealMatch()
            .accountsStrict({
              signer: bot.publicKey,
              sessionToken: null,
              matchAccount: mPda,
              matchSecret: sPda,
              permission: permPda,
              permissionProgram: PERMISSION_PROGRAM_ID,
              ephemeralVault: EPHEMERAL_VAULT_ID,
              magicProgram: MAGIC_PROGRAM_ID,
            })
            .instruction()
        );
        await sendAndPollTx(teeConn, bot, sealTx, true);
        await sleep(150);
      }
      const vrfTx = new Transaction();
      if (!sec || !sec.revealedA) {
        vrfTx.add(
          await (teeProg.methods as any)
            .revealSecret(0, ZERO_32)
            .accountsStrict({ signer: bot.publicKey, sessionToken: null, matchAccount: mPda, matchSecret: sPda })
            .instruction()
        );
      }
      if (!sec || !sec.revealedB) {
        vrfTx.add(
          await (teeProg.methods as any)
            .revealSecret(1, ZERO_32)
            .accountsStrict({ signer: bot.publicKey, sessionToken: null, matchAccount: mPda, matchSecret: sPda })
            .instruction()
        );
      }
      vrfTx.add(
        await (teeProg.methods as any)
          .requestBattleVrf([...randomBytes(32)])
          .accountsStrict({
            payer: bot.publicKey,
            sessionToken: null,
            matchAccount: mPda,
            matchSecret: sPda,
            oracleQueue: DEFAULT_EPHEMERAL_QUEUE,
            programIdentity: pda([Buffer.from("identity")]),
            vrfProgram: VRF_PROGRAM_ID,
            slotHashes: SYSVAR_SLOT_HASHES_PUBKEY,
            systemProgram: SystemProgram.programId,
          })
          .instruction()
      );
      await sendAndPollTx(teeConn, bot, vrfTx, true);
      stTee = 2;
    }

    if (stTee === 2) {
      for (let i = 0; i < 65; i++) {
        mTee = await (teeProg.account as any).matchAccount.fetch(mPda);
        stTee = Number(mTee.status);
        if (stTee >= 3) break;
        await sleep(250);
      }
      if (stTee < 3) throw new Error("Waiting for MagicBlock VRF oracle callback…");
    }

    if (stTee === 3) {
      if (!mTee.crankActive) {
        const crankIx = await (teeProg.methods as any)
          .startBattleCrank()
          .accountsStrict({
            matchAccount: mPda,
            crankSigner: pda([Buffer.from("crank-executor"), mPda.toBuffer()], CRANK_PROGRAM_ID),
            magicProgram: MAGIC_PROGRAM_ID,
          })
          .instruction();
        await sendAndPollTx(teeConn, bot, new Transaction().add(crankIx), true).catch(() => undefined);
      }
      for (let i = 0; i < 40; i++) {
        mTee = await (teeProg.account as any).matchAccount.fetch(mPda);
        stTee = Number(mTee.status);
        if (stTee >= 4) break;
        if (botIsParticipant && stTee === 3 && (i === 2 || (i > 2 && i % 4 === 0))) {
          const stepIx = await (teeProg.methods as any)
            .stepBattleManual(15)
            .accountsStrict({ signer: bot.publicKey, sessionToken: null, matchAccount: mPda })
            .instruction();
          await sendAndPollTx(teeConn, bot, new Transaction().add(stepIx), true).catch(() => undefined);
          mTee = await (teeProg.account as any).matchAccount.fetch(mPda);
          stTee = Number(mTee.status);
          if (stTee >= 4) break;
        }
        await sleep(250);
      }
      if (stTee < 4) throw new Error("Waiting for MagicBlock Crank to finish battle rounds…");
    }

    if (stTee === 4) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const l1Info = await conn.getAccountInfo(mPda, "confirmed");
        if (l1Info?.owner.equals(PROGRAM_ID)) break;
        const finIx = await (teeProg.methods as any)
          .finalizeAndUndelegate()
          .accountsStrict({
            payer: bot.publicKey,
            matchAccount: mPda,
            matchSecret: sPda,
            permission: permPda,
            permissionProgram: PERMISSION_PROGRAM_ID,
            ephemeralVault: EPHEMERAL_VAULT_ID,
            magicProgram: MAGIC_PROGRAM_ID,
            magicContext: MAGIC_CONTEXT_ID,
          })
          .instruction();
        await sendAndPollTx(teeConn, bot, new Transaction().add(finIx), true).catch(() => undefined);
        for (let w = 0; w < 24; w++) {
          const chk = await conn.getAccountInfo(mPda, "confirmed");
          if (chk?.owner.equals(PROGRAM_ID)) break;
          await sleep(250);
        }
      }
    }
  }

  const finalInfo = await conn.getAccountInfo(mPda, "confirmed");
  if (finalInfo?.owner.equals(PROGRAM_ID)) {
    const m = await (l1Prog.account as any).matchAccount.fetch(mPda);
    if (Number(m.status) === 4) {
      const settleIx = await (l1Prog.methods as any)
        .settleMatch()
        .accountsStrict({
          payer: bot.publicKey,
          config,
          escrowState,
          matchAccount: mPda,
          deckA: pda([Buffer.from("deck"), u64le(BigInt(m.deckA.toString()))]),
          deckB: pda([Buffer.from("deck"), u64le(BigInt(m.deckB.toString()))]),
          profileA: pda([Buffer.from("player"), new PublicKey(m.playerA).toBuffer()]),
          profileB: pda([Buffer.from("player"), new PublicKey(m.playerB).toBuffer()]),
          escrowAuth: pda([Buffer.from("escrow_auth")]),
          escrowTusd,
          prizeTusd,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction();
      await sendAndPollTx(conn, bot, new Transaction().add(settleIx));
    }
    const settled = await (l1Prog.account as any).matchAccount.fetch(mPda);
    return { status: Number(settled.status) };
  }

  return { status: 4 };
}

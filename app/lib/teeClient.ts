"use client";
import { getAuthToken } from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  type Connection,
  PublicKey,
  SYSVAR_SLOT_HASHES_PUBKEY,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  DEFAULT_EPHEMERAL_QUEUE,
  DELEGATION_PROGRAM_ID,
  EPHEMERAL_VAULT_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  MAGIC_TEE_RPC,
  PERMISSION_PROGRAM_ID,
  VRF_PROGRAM_ID,
  baseConnection,
  teeConnection,
} from "./chain";
import { PROGRAM_ID, getProgram } from "./contracts";
import {
  VAULT_ROLE_ESCROW_TUSD,
  VAULT_ROLE_PRIZE_TUSD,
  configPda,
  crankSignerPda,
  deckPda,
  escrowAuthPda,
  escrowStatePda,
  matchPda,
  permissionPda,
  playerPda,
  programIdentityPda,
  protocolVaultPda,
  secretPda,
} from "./pda";
import { ZERO_32, loadMatchSalt } from "./secrets";
import { ensureCommitted, isTerminalRace } from "./settlement";
import { buildDelegateMatchTx } from "./tx";

const TOKEN_PREFIX = "trumpd.tee.jwt.";

export async function getClientTeeToken(
  pubkey: PublicKey,
  signMessage: (msg: Uint8Array) => Promise<Uint8Array>
): Promise<string> {
  const key = `${TOKEN_PREFIX}${pubkey.toBase58()}`;
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as { token: string; expiresAt: number };
      if (parsed.token && parsed.expiresAt > Date.now() + 60_000) return parsed.token;
    }
  } catch {}

  const res = await getAuthToken(MAGIC_TEE_RPC, pubkey, signMessage);
  try {
    sessionStorage.setItem(key, JSON.stringify(res));
  } catch {}
  return res.token;
}

export async function advanceMatchFlow({
  matchId,
  me,
  signMessage,
  sendTx,
}: {
  matchId: bigint;
  me: PublicKey;
  signMessage: (msg: Uint8Array) => Promise<Uint8Array>;
  sendTx: (
    build: Transaction | (() => Promise<Transaction>),
    connection?: Connection
  ) => Promise<string>;
}): Promise<{ stage: string; sig?: string; target: "l1" | "tee" }> {
  const base = baseConnection();
  const mPda = matchPda(matchId, PROGRAM_ID);
  const sPda = secretPda(matchId, PROGRAM_ID);
  const permPda = permissionPda(sPda);
  const info = await base.getAccountInfo(mPda, "confirmed");
  if (!info) throw new Error(`Match #${matchId} not found`);

  const l1Prog = getProgram(base, me);

  if (info.owner.equals(PROGRAM_ID)) {
    const m = await (l1Prog.account as any).matchAccount.fetch(mPda);
    const st = Number(m.status);
    if (st === 1) {
      const sig = await sendTx(() => buildDelegateMatchTx(me, matchId), base);
      return { stage: "Delegated to MagicBlock PER TEE", sig, target: "l1" };
    }
    if (st === 4) {
      let sig: string | undefined;
      try {
        const ix = await (l1Prog.methods as any)
          .settleMatch()
          .accountsStrict({
            payer: me,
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
            tokenProgram: new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
            systemProgram: SystemProgram.programId,
          })
          .instruction();
        sig = await sendTx(new Transaction().add(ix), base);
      } catch (e) {
        if (!isTerminalRace(e)) throw e;
      }
      return { stage: "Settled stakes & Elo on L1", sig, target: "l1" };
    }
    return { stage: `Status ${st} on L1`, target: "l1" };
  }

  if (!info.owner.equals(DELEGATION_PROGRAM_ID)) {
    throw new Error("Unexpected match owner account");
  }

  const token = await getClientTeeToken(me, signMessage);
  const tee = teeConnection(token);
  const teeProg = getProgram(tee, me);
  const m = await (teeProg.account as any).matchAccount.fetch(mPda);
  // Sealed MatchSecret accounts refuse RPC reads (is_private=true, members=[]); null means already sealed.
  const sec = await (teeProg.account as any).matchSecret.fetchNullable(sPda);
  const st = Number(m.status);
  const pA = new PublicKey(m.playerA);
  const pB = new PublicKey(m.playerB);
  const isA = pA.equals(me);
  const isB = pB.equals(me);
  const mySide = isA ? 0 : isB ? 1 : -1;
  const revKey = `trumpd.tee.revealed.${matchId}.${mySide}`;
  const localRevealed = (() => {
    try {
      return mySide >= 0 && sessionStorage.getItem(revKey) === "1";
    } catch {
      return false;
    }
  })();

  if (st === 1) {
    const tx = new Transaction();
    if (sec && !sec.sealed && (isA || isB)) {
      tx.add(
        await (teeProg.methods as any)
          .sealMatch()
          .accountsStrict({
            signer: me,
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
    }
    let revealedNow = false;
    if (isA && (!sec ? !localRevealed : !sec.revealedA)) {
      const saltA = loadMatchSalt(matchId, 0) ?? ZERO_32;
      tx.add(
        await (teeProg.methods as any)
          .revealSecret(0, saltA)
          .accountsStrict({
            signer: me,
            sessionToken: null,
            matchAccount: mPda,
            matchSecret: sPda,
          })
          .instruction()
      );
      revealedNow = true;
    }
    if (isB && (!sec ? !localRevealed : !sec.revealedB)) {
      const saltB = loadMatchSalt(matchId, 1) ?? ZERO_32;
      tx.add(
        await (teeProg.methods as any)
          .revealSecret(1, saltB)
          .accountsStrict({
            signer: me,
            sessionToken: null,
            matchAccount: mPda,
            matchSecret: sPda,
          })
          .instruction()
      );
      revealedNow = true;
    }
    const bothKnownRevealed = Boolean(
      sec &&
        ((isA && Boolean(sec.revealedB) && (Boolean(sec.revealedA) || revealedNow)) ||
          (isB && Boolean(sec.revealedA) && (Boolean(sec.revealedB) || revealedNow)) ||
          (!isA && !isB && Boolean(sec.revealedA) && Boolean(sec.revealedB)))
    );
    if (bothKnownRevealed || (sec === null && localRevealed && (isA || isB))) {
      const seed = Array.from(crypto.getRandomValues(new Uint8Array(32)));
      tx.add(
        await (teeProg.methods as any)
          .requestBattleVrf(seed)
          .accountsStrict({
            payer: me,
            sessionToken: null,
            matchAccount: mPda,
            matchSecret: sPda,
            oracleQueue: DEFAULT_EPHEMERAL_QUEUE,
            programIdentity: programIdentityPda(PROGRAM_ID),
            vrfProgram: VRF_PROGRAM_ID,
            slotHashes: SYSVAR_SLOT_HASHES_PUBKEY,
            systemProgram: SystemProgram.programId,
          })
          .instruction()
      );
    }
    if (!tx.instructions.length) {
      return { stage: "Waiting for opponent to seal & reveal inside TEE", target: "tee" };
    }
    const sig = await sendTx(tx, tee);
    if (revealedNow && mySide >= 0) {
      try {
        sessionStorage.setItem(revKey, "1");
      } catch {}
    }
    return {
      stage: bothKnownRevealed || localRevealed ? "Requested VRF inside TEE" : "Sealed PER & revealed secret inside TEE",
      sig,
      target: "tee",
    };
  }

  if (st === 2) {
    return { stage: "Waiting for VRF oracle callback in TEE…", target: "tee" };
  }

  if (st === 3) {
    const tx = new Transaction();
    if (!m.crankActive) {
      tx.add(
        await (teeProg.methods as any)
          .startBattleCrank()
          .accountsStrict({
            matchAccount: mPda,
            crankSigner: crankSignerPda(mPda),
            magicProgram: MAGIC_PROGRAM_ID,
          })
          .instruction()
      );
    } else if (isA || isB) {
      tx.add(
        await (teeProg.methods as any)
          .stepBattleManual(15)
          .accountsStrict({
            signer: me,
            sessionToken: null,
            matchAccount: mPda,
          })
          .instruction()
      );
    }
    if (tx.instructions.length) {
      const sig = await sendTx(tx, tee);
      return { stage: "Scheduled Crank / Manual step executed on TEE", sig, target: "tee" };
    }
    return { stage: "Autonomous MagicBlock Crank executing rounds on TEE…", target: "tee" };
  }

  if (st === 4) {
    let sig: string | undefined;
    await ensureCommitted({
      isCommitted: async () => Boolean((await base.getAccountInfo(mPda, "confirmed"))?.owner.equals(PROGRAM_ID)),
      finalize: async () => {
        const ix = await (teeProg.methods as any)
          .finalizeAndUndelegate()
          .accountsStrict({
            payer: me,
            matchAccount: mPda,
            matchSecret: sPda,
            permission: permPda,
            permissionProgram: PERMISSION_PROGRAM_ID,
            ephemeralVault: EPHEMERAL_VAULT_ID,
            magicProgram: MAGIC_PROGRAM_ID,
            magicContext: MAGIC_CONTEXT_ID,
          })
          .instruction();
        sig = await sendTx(new Transaction().add(ix), tee);
      },
      wait: () => new Promise((r) => setTimeout(r, 500)),
    });
    return { stage: "Committed battle result & undelegated back to L1", sig, target: "tee" };
  }

  return { stage: `TEE status ${st}`, target: "tee" };
}

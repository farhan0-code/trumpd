"use client";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Gate } from "@/components/NotDeployed";
import { DELEGATION_PROGRAM_ID, baseConnection, explorerAddr, teeConnection } from "@/lib/chain";
import { PROGRAM_ID, STATUS, TIERS, ZERO_PUBKEY, cards, fmtUsd, getProgram } from "@/lib/contracts";
import { simulateWithLogWasm, type EngineAction, type EngineSimOutcome } from "@/lib/engine";
import { deckPda, matchPda } from "@/lib/pda";

const KIND = ["attacks", "heals", "swaps", "enters"];

export default function Match() {
  const id = BigInt(useParams<{ id: string }>().id);
  const [replay, setReplay] = useState<{ outcome: EngineSimOutcome; actions: EngineAction[] } | null>(null);
  const [replayErr, setReplayErr] = useState<string | null>(null);
  const [shown, setShown] = useState(0);

  const q = useQuery({
    queryKey: ["match-detail", id.toString()],
    refetchInterval: 4000,
    queryFn: async () => {
      const base = baseConnection();
      const prog = getProgram(base);
      const mPda = matchPda(id, PROGRAM_ID);
      const info = await base.getAccountInfo(mPda, "confirmed");
      if (!info) return null;
      const delegated = info.owner.equals(DELEGATION_PROGRAM_ID);
      let m: any = null;
      if (delegated) {
        m = await (getProgram(teeConnection()).account as any).matchAccount.fetchNullable(mPda);
      } else if (info.owner.equals(PROGRAM_ID)) {
        m = prog.coder.accounts.decode("matchAccount", info.data);
      }
      if (!m) return null;
      const [dA, dB] = await Promise.all([
        (prog.account as any).deckAccount.fetchNullable(deckPda(BigInt(m.deckA.toString()), PROGRAM_ID)),
        BigInt(m.deckB.toString()) > 0n
          ? (prog.account as any).deckAccount.fetchNullable(deckPda(BigInt(m.deckB.toString()), PROGRAM_ID))
          : Promise.resolve(null),
      ]);
      return { m, dA, dB, delegated, mPda: mPda.toBase58() };
    },
  });

  const m = q.data?.m;
  const resolved = Boolean(m && Number(m.status) >= 4);

  useEffect(() => {
    if (!resolved || !m) return;
    let cancel = false;
    const tA = Number(q.data?.dA?.tier ?? m.tierA ?? 0);
    const tB = Number(q.data?.dB?.tier ?? m.tierB ?? 0);
    simulateWithLogWasm(m.seed, tA, tB)
      .then((res) => {
        if (!cancel) {
          setReplay(res);
          setReplayErr(null);
        }
      })
      .catch((e) => {
        if (!cancel) setReplayErr(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancel = true;
    };
  }, [resolved, id.toString(), Number(m?.status ?? 0)]); // eslint-disable-line

  const actions = replay?.actions ?? [];
  useEffect(() => {
    if (!actions.length) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(actions.length);
      return;
    }
    setShown(0);
    const t = setInterval(() => setShown((s) => (s >= actions.length ? s : s + 1)), 350);
    return () => clearInterval(t);
  }, [actions.length]);

  let verdict: React.ReactNode = null;
  if (replay && m) {
    const pA = m.playerA?.toBase58?.() ?? String(m.playerA);
    const pB = m.playerB?.toBase58?.() ?? String(m.playerB);
    const win = m.winner?.toBase58?.() ?? ZERO_PUBKEY;
    const side = replay.outcome.winnerSide;
    const replayWinner = side === 0 ? pA : side === 1 ? pB : ZERO_PUBKEY;
    const ok = replayWinner === win && Number(m.rounds) === replay.outcome.rounds;
    verdict = ok ? (
      <p>✓ Rust WASM replay winner &amp; round count ({replay.outcome.rounds}) match the onchain Solana settlement bit-for-bit.</p>
    ) : (
      <p className="err">✗ MISMATCH: WASM {replayWinner} ({replay.outcome.rounds}r) vs onchain {win} ({m.rounds}r)</p>
    );
  }

  const name = (c: number) => cards[c]?.name ?? `#${c}`;
  const winnerStr = m?.winner?.toBase58?.() ?? ZERO_PUBKEY;

  return (
    <Gate>
      <h1>Match #{String(id)}</h1>
      <div className="card">
        <h2>{m ? STATUS[Number(m.status)] : "Loading…"}</h2>
        <p>
          <small>
            MagicBlock PER confidential commit-reveal + VRF Ephemeral Queue + Scheduled Crank · Replay computed deterministically by Rust <code>engine.wasm</code>.
          </small>
        </p>
        {q.data?.mPda && (
          <p>
            <small>
              <a href={explorerAddr(q.data.mPda, "l1")} target="_blank" rel="noreferrer">Solana L1 Match PDA</a> ·{" "}
              <a href={explorerAddr(q.data.mPda, "tee")} target="_blank" rel="noreferrer">MagicBlock TEE State</a>
            </small>
          </p>
        )}
        {m && (
          <p className="tabular">
            {TIERS[Number(q.data?.dA?.tier ?? m.tierA)]} (deck #{String(m.deckA)}) vs{" "}
            {TIERS[Number(q.data?.dB?.tier ?? m.tierB)]} (deck #{String(m.deckB)}) · stakes{" "}
            {fmtUsd(BigInt(m.stakeA.toString()))} / {fmtUsd(BigInt(m.stakeB.toString()))} tUSD · winner{" "}
            {winnerStr === ZERO_PUBKEY ? "draw" : winnerStr}
          </p>
        )}
        {!resolved && m && <p>Waiting for VRF &amp; TEE crank completion…</p>}
        {verdict}
        {replayErr && <p className="err" aria-live="polite">WASM replay failed: {replayErr}</p>}
        <p><small>Elo rating changes and tUSD stake settlements appear in Arena ratings and My decks.</small></p>
      </div>
      <div className="card">
        <h3>Replay log</h3>
        {actions.length === 0 ? (
          <p>Waiting for actions…</p>
        ) : (
          actions.slice(0, shown).map((a, i) => (
            <div className="rate-row" key={i}>
              <span>
                R{a.round} · side {a.side ? "B" : "A"}: <b>{name(a.cardId)}</b> {KIND[a.kind] ?? "acts"}
                {a.kind === 0 && (
                  <> {name(a.targetCardId)} for {a.damage}{a.crit ? " (crit)" : ""}{a.dodged ? " (dodged)" : ""} → HP {a.targetHpAfter}</>
                )}
                {a.kind === 1 && <> {name(a.targetCardId)} → HP {a.targetHpAfter}</>}
              </span>
            </div>
          ))
        )}
      </div>
    </Gate>
  );
}

"use client";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { useQuery } from "@tanstack/react-query";
import { DELEGATION_PROGRAM_ID, baseConnection } from "@/lib/chain";
import { PROGRAM_ID, ZERO_PUBKEY, getProgram } from "@/lib/contracts";
import { configPda, matchPda, playerPda } from "@/lib/pda";
import { useSolanaWallet } from "@/lib/wallet";

const MAX = 150;
const short = (a: string) => `${a.slice(0, 5)}…${a.slice(-4)}`;

export default function Leaderboard() {
  const { address } = useSolanaWallet();

  const botQ = useQuery({
    queryKey: ["practice-bot-address"],
    staleTime: Infinity,
    queryFn: async () => {
      const r = await fetch("/api/bot").then((x) => x.json()).catch(() => ({}));
      return (r?.address as string | null) ?? "";
    },
  });
  const botAddr = botQ.data ?? "";

  const q = useQuery({
    queryKey: ["leaderboard"],
    refetchInterval: 10000,
    queryFn: async () => {
      const base = baseConnection();
      const prog = getProgram(base);
      const cfg = await (prog.account as any).protocolConfig.fetchNullable(configPda(PROGRAM_ID));
      const n = Number(cfg?.matchCount?.toString() ?? "0");
      const ids = Array.from({ length: Math.min(n, MAX) }, (_, i) => BigInt(n - i));
      const pdas = ids.map((id) => matchPda(id, PROGRAM_ID));
      const infos = pdas.length ? await base.getMultipleAccountsInfo(pdas, "confirmed") : [];

      const stats = new Map<string, { w: number; l: number; d: number }>();
      for (let i = 0; i < pdas.length; i++) {
        const info = infos[i];
        if (!info || info.owner.equals(DELEGATION_PROGRAM_ID) || !info.owner.equals(PROGRAM_ID)) continue;
        let m: any;
        try {
          m = prog.coder.accounts.decode("matchAccount", info.data);
        } catch {
          continue;
        }
        const a = m.playerA?.toBase58?.();
        const b = m.playerB?.toBase58?.();
        for (const p of [a, b]) {
          if (p && p !== ZERO_PUBKEY && !stats.has(p)) stats.set(p, { w: 0, l: 0, d: 0 });
        }
        if (Number(m.status) !== 5) continue;
        const win = m.winner?.toBase58?.() ?? ZERO_PUBKEY;
        if (win === ZERO_PUBKEY) {
          if (a && stats.has(a)) stats.get(a)!.d++;
          if (b && stats.has(b)) stats.get(b)!.d++;
        } else {
          if (stats.has(win)) stats.get(win)!.w++;
          const loser = win === a ? b : a;
          if (loser && stats.has(loser)) stats.get(loser)!.l++;
        }
      }

      const players = [...stats.keys()];
      const rows = await Promise.all(
        players.map(async (p) => {
          let r = 500;
          try {
            const prof = await (prog.account as any).playerProfile.fetchNullable(
              playerPda(new PublicKey(p), PROGRAM_ID)
            );
            if (prof) r = Number(prof.rating);
          } catch {}
          return { p, r, ...stats.get(p)! };
        })
      );
      rows.sort((x, y) => y.r - x.r || y.w - x.w);
      return { n, rows };
    },
  });

  const n = q.data?.n ?? 0;
  const rows = q.data?.rows ?? [];

  return (
    <div className="qm-screen lb-screen">
      <header className="qm-top">
        <Link className="cm-btn qm-back" href="/">◀ MENU</Link>
        <Link className="cm-btn cm-play qm-back" href="/play">BATTLE</Link>
      </header>
      <h1 className="lb-title">LEADERBOARD</h1>
      <section className="qm-card lb-card">
        {!n && <p>No matches yet. Be the first: tap Battle.</p>}
        {n > 0 && !rows.length && <p>Loading ratings from Solana Devnet…</p>}
        <ol className="lb-list">
          {rows.map((row, i) => (
            <li key={row.p} className={`${row.p === address ? "me" : ""} ${i < 3 ? `top top-${i + 1}` : ""}`}>
              <span className="lb-rank">{i < 3 ? ["🥇", "🥈", "🥉"][i] : i + 1}</span>
              <span className="lb-who">
                {row.p === address ? "You" : botAddr && row.p === botAddr ? "🤖 Practice bot" : short(row.p)}
                <small>{row.w}W · {row.l}L{row.d ? ` · ${row.d}D` : ""}</small>
              </span>
              <b className="lb-rating">{row.r || 500}</b>
            </li>
          ))}
        </ol>
      </section>
      <p className="qm-foot">Elo ratings stored onchain on Solana Devnet · {n} matches</p>
    </div>
  );
}

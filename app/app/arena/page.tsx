"use client";
import Link from "next/link";
import { useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate } from "@/components/NotDeployed";
import { TxButton } from "@/components/TxButton";
import { DELEGATION_PROGRAM_ID, baseConnection, explorerTx, teeConnection } from "@/lib/chain";
import {
  PROGRAM_ID,
  STATUS,
  TIERS,
  ZERO_PUBKEY,
  fmtUsd,
  getProgram,
  isValidSolanaAddress,
} from "@/lib/contracts";
import { configPda, matchPda, playerPda } from "@/lib/pda";
import { advanceMatchFlow } from "@/lib/teeClient";
import {
  buildAcceptChallengeTx,
  buildCreateChallengeTx,
  buildExpireChallengeTx,
  buildReclaimStuckTx,
} from "@/lib/tx";
import { useDecks } from "@/lib/useDecks";
import { useSolanaWallet } from "@/lib/wallet";

function MatchRow({
  id,
  m,
  delegated,
  myDecks,
  refetch,
}: {
  id: bigint;
  m: any;
  delegated: boolean;
  myDecks: bigint[];
  refetch: () => void;
}) {
  const { address, pubkey, sendTx, signMessage } = useSolanaWallet();
  const [picked, setDeck] = useState<string>("");
  const [teeBusy, setTeeBusy] = useState(false);
  const [teeInfo, setTeeInfo] = useState<{ msg: string; sig?: string; target: "l1" | "tee" } | null>(null);
  const [teeErr, setTeeErr] = useState<string | null>(null);

  const deck = picked || (myDecks[0] ? String(myDecks[0]) : "");
  const st = Number(m.status);
  const playerA = m.playerA?.toBase58?.() ?? String(m.playerA);
  const playerB = m.playerB?.toBase58?.() ?? String(m.playerB);
  const mineA = address && playerA === address;
  const participant = Boolean(address && (playerA === address || playerB === address));
  const stakeA = BigInt(m.stakeA.toString());
  const staked = stakeA > 0n;
  const deckSelectId = `accept-deck-${String(id)}`;

  async function runNextMagicStep() {
    if (!pubkey) return;
    setTeeBusy(true);
    setTeeErr(null);
    try {
      const res = await advanceMatchFlow({ matchId: id, me: pubkey, signMessage, sendTx });
      setTeeInfo({ msg: res.stage, sig: res.sig, target: res.target });
      refetch();
    } catch (e) {
      setTeeErr(e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      setTeeBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="rate-row">
        <b>
          Match #{String(id)} · {STATUS[st] ?? `Status ${st}`}
          {delegated ? " (TEE)" : ""}
        </b>
        <span className="tabular">
          Deck A #{String(m.deckA)} · {staked ? `Staked ${fmtUsd(stakeA)} tUSD` : "Rank-only"}
        </span>
      </div>
      {st === 5 && (
        <p>
          <Link href={`/match/${id}`}>Watch replay</Link>
        </p>
      )}
      {st === 0 && !mineA && (
        <div className="field-grid">
          <div className="field">
            <label htmlFor={deckSelectId}>Deck to accept with</label>
            <select id={deckSelectId} value={deck} onChange={(e) => setDeck(e.target.value)}>
              {myDecks.map((d) => (
                <option key={String(d)} value={String(d)}>
                  Deck #{String(d)}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ justifyContent: "flex-end" }}>
            <TxButton
              label="Accept challenge"
              fnName="accept_challenge"
              disabled={!pubkey || !deck}
              onConfirmed={refetch}
              build={() => buildAcceptChallengeTx(pubkey!, id, BigInt(deck))}
            />
          </div>
        </div>
      )}
      {st === 0 && (
        <TxButton
          label="Expire challenge (after 1h)"
          fnName="expire_challenge"
          disabled={!pubkey}
          onConfirmed={refetch}
          build={() => buildExpireChallengeTx(pubkey!, id)}
        />
      )}
      {[1, 2, 3, 4].includes(st) && (
        <div className="row">
          {participant && (
            <button type="button" disabled={teeBusy} onClick={runNextMagicStep}>
              {teeBusy
                ? "Executing…"
                : !delegated && st === 1
                  ? "1. Delegate to PER TEE"
                  : st === 1
                    ? "2. Seal PER + Reveal + Request VRF (TEE)"
                    : st === 3
                      ? "3. Run Crank / Step in TEE"
                      : st === 4 && delegated
                        ? "4. Finalize & Undelegate to L1"
                        : st === 4
                          ? "5. Settle Match on L1"
                          : "Refresh TEE Status"}
            </button>
          )}
          {teeInfo && (
            <p aria-live="polite">
              <small>
                {teeInfo.msg}{" "}
                {teeInfo.sig && (
                  <a href={explorerTx(teeInfo.sig, teeInfo.target)} target="_blank" rel="noreferrer">
                    View on {teeInfo.target.toUpperCase()} explorer
                  </a>
                )}
              </small>
            </p>
          )}
          {teeErr && (
            <p className="err" aria-live="polite">
              {teeErr}
            </p>
          )}
          {!delegated && st === 1 && (
            <TxButton
              label="Reclaim stuck (after 10m)"
              fnName="reclaim_stuck_match"
              disabled={!pubkey}
              onConfirmed={refetch}
              build={() => buildReclaimStuckTx(pubkey!, id)}
            />
          )}
        </div>
      )}
    </div>
  );
}

export default function Arena() {
  const { pubkey, address } = useSolanaWallet();
  const { decks } = useDecks();
  const qc = useQueryClient();
  const live = decks.filter((d) => !d.retired);
  const [deck, setDeck] = useState("");
  const [opp, setOpp] = useState("");

  const q = useQuery({
    queryKey: ["arena-matches", address],
    refetchInterval: 6000,
    queryFn: async () => {
      const base = baseConnection();
      const prog = getProgram(base, pubkey);
      const teeProg = getProgram(teeConnection(), pubkey);
      const cfg = await (prog.account as any).protocolConfig.fetchNullable(configPda(PROGRAM_ID));
      const n = Number(cfg?.matchCount?.toString() ?? "0");
      const ids = Array.from({ length: Math.min(n, 8) }, (_, i) => BigInt(n - i));
      const pdas = ids.map((id) => matchPda(id, PROGRAM_ID));
      const infos = pdas.length ? await base.getMultipleAccountsInfo(pdas, "confirmed") : [];

      const rows: { id: bigint; m: any; delegated: boolean }[] = [];
      for (let i = 0; i < ids.length; i++) {
        const info = infos[i];
        if (!info) continue;
        const delegated = info.owner.equals(DELEGATION_PROGRAM_ID);
        let m: any = null;
        try {
          if (delegated) {
            m = await (teeProg.account as any).matchAccount.fetchNullable(pdas[i]);
          }
          if (!m && info.owner.equals(PROGRAM_ID)) {
            m = prog.coder.accounts.decode("matchAccount", info.data);
          }
        } catch {}
        if (m) rows.push({ id: ids[i], m, delegated });
      }

      const playerSet = new Set<string>();
      for (const r of rows) {
        const a = r.m.playerA?.toBase58?.();
        const b = r.m.playerB?.toBase58?.();
        if (a && a !== ZERO_PUBKEY) playerSet.add(a);
        if (b && b !== ZERO_PUBKEY) playerSet.add(b);
      }
      const players = [...playerSet];
      const ratings = await Promise.all(
        players.map(async (p) => {
          try {
            const prof = await (prog.account as any).playerProfile.fetchNullable(
              playerPda(new PublicKey(p), PROGRAM_ID)
            );
            return prof ? Number(prof.rating) : 500;
          } catch {
            return 500;
          }
        })
      );
      return { n, rows, players, ratings };
    },
  });

  const sel = deck || (live[0] ? String(live[0].id) : "");
  const stake = live.find((d) => String(d.id) === sel);
  const oppOk = opp === "" || isValidSolanaAddress(opp);
  const refetch = () => qc.invalidateQueries({ queryKey: ["arena-matches"] });

  return (
    <Gate>
      <h1>Onchain arena</h1>
      <div className="card">
        <h2>Create challenge</h2>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="challenge-deck">Your deck</label>
            <select id="challenge-deck" value={sel} onChange={(e) => setDeck(e.target.value)}>
              {live.length === 0 && <option value="">No active decks</option>}
              {live.map((d) => (
                <option key={String(d.id)} value={String(d.id)}>
                  {TIERS[d.tier]} Deck #{String(d.id)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="challenge-opponent">Opponent Solana address (optional)</label>
            <input
              id="challenge-opponent"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="Leave blank for an open challenge…"
              value={opp}
              onChange={(e) => setOpp(e.target.value)}
            />
            {!oppOk && <span className="err">Enter a valid Solana base58 address or leave blank.</span>}
          </div>
        </div>
        {stake && (
          <p className="tabular">
            <small>
              {stake.available > 0n
                ? "Escrow covers the stake: staked match if both sides can cover theirs; otherwise Rank-only."
                : "Escrow is empty: this challenge runs Rank-only."}{" "}
              Available escrow: {fmtUsd(stake.available)} tUSD.
            </small>
          </p>
        )}
        <TxButton
          label="Create challenge"
          fnName="create_challenge"
          disabled={!pubkey || !sel || !oppOk}
          onConfirmed={refetch}
          build={() =>
            buildCreateChallengeTx(
              pubkey!,
              BigInt(sel),
              opp ? new PublicKey(opp) : PublicKey.default
            )
          }
        />
      </div>

      <h2>Recent matches</h2>
      {q.isLoading && <div className="card"><p>Loading recent matches…</p></div>}
      {!q.isLoading && !(q.data?.rows ?? []).length && (
        <div className="card"><p>No recent matches found onchain.</p></div>
      )}
      {(q.data?.rows ?? []).map((r) => (
        <MatchRow
          key={String(r.id)}
          id={r.id}
          m={r.m}
          delegated={r.delegated}
          myDecks={live.map((d) => d.id)}
          refetch={refetch}
        />
      ))}

      <div className="card">
        <h3>Recent player ratings</h3>
        {(q.data?.players ?? []).length === 0 ? (
          <p>No active players in recent matches.</p>
        ) : (
          (q.data?.players ?? []).map((p, i) => (
            <div className="rate-row" key={p}>
              <span>
                {p.slice(0, 6)}…{p.slice(-4)}
              </span>
              <b className="tabular">{q.data?.ratings[i] ?? 500}</b>
            </div>
          ))
        )}
      </div>
    </Gate>
  );
}

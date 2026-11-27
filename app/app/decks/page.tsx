"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate } from "@/components/NotDeployed";
import { TxButton } from "@/components/TxButton";
import { baseConnection } from "@/lib/chain";
import {
  ASSETS,
  PROGRAM_ID,
  TIERS,
  TUSD_DECIMALS,
  cards,
  fmtGold,
  fmtUsd,
  getProgram,
  parseUnitsStr,
  rateSources,
} from "@/lib/contracts";
import { configPda, oraclePda } from "@/lib/pda";
import { buildCheckpointTx, buildSeedEscrowTx } from "@/lib/tx";
import { svgFromUri, useDecks } from "@/lib/useDecks";
import { useSolanaWallet } from "@/lib/wallet";

function Rates() {
  const q = useQuery({
    queryKey: ["oracle-rates"],
    refetchInterval: 15000,
    queryFn: async () => {
      const prog = getProgram(baseConnection());
      const oracle = await (prog.account as any).rateOracle.fetchNullable(oraclePda(PROGRAM_ID));
      if (!oracle) return null;
      const lastUpdate = Number(oracle.lastUpdate.toString());
      const stale = Math.floor(Date.now() / 1000) - lastUpdate > 7200;
      return {
        ratesBps: (oracle.ratesBps as number[]).map(Number),
        lastUpdate,
        stale,
        mainnetSlot: oracle.mainnetSlot.toString(),
      };
    },
  });

  return (
    <div className="card">
      <h3>Rates</h3>
      <p><small>Rates track live Raydium CLMM APR feeds and publish to Solana Devnet RateOracle; payouts are reserve-funded Devnet tUSD.</small></p>
      {TIERS.map((name, tier) => {
        const src = rateSources.find(
          (s) => String(s.tier) === String(tier) || String(s.tier).toLowerCase() === name.toLowerCase()
        );
        const bps = q.data?.ratesBps[tier];
        return (
          <div key={name}>
            {name}: {bps === undefined ? "…" : (bps / 100).toFixed(2) + "%"} APR ·{" "}
            {src?.live ? (
              <>
                feed: <a href={src.sourceUrl} target="_blank" rel="noreferrer">{src.source}</a> (read {src.readAt})
              </>
            ) : (
              "demo rate, not live"
            )}
            {src?.note && <div><small>{src.note}</small></div>}
          </div>
        );
      })}
      <small>
        Last update: {q.data?.lastUpdate ? new Date(q.data.lastUpdate * 1000).toLocaleString() : "never"}
        {q.data?.mainnetSlot ? ` · Devnet slot ${q.data.mainnetSlot}` : ""}
        {q.data?.stale ? <b className="err"> · stale</b> : null}
      </small>
    </div>
  );
}

export default function Decks() {
  const { pubkey } = useSolanaWallet();
  const { decks, refetch } = useDecks();
  const qc = useQueryClient();
  const [seed, setSeed] = useState("1");

  const cfgQ = useQuery({
    queryKey: ["protocol-config"],
    queryFn: async () => {
      const prog = getProgram(baseConnection());
      return (prog.account as any).protocolConfig.fetchNullable(configPda(PROGRAM_ID));
    },
  });

  const isAuthority = Boolean(pubkey && cfgQ.data?.authority && pubkey.equals(cfgQ.data.authority));

  return (
    <Gate>
      <Rates />
      {decks.length === 0 && <div className="card">No decks yet. Deposit first.</div>}
      {decks.map((d) => {
        const svg = svgFromUri(d.uri);
        const lineup = cards.filter((c) => c.tier === d.tier);
        return (
          <div className="card" key={String(d.id)}>
            <div className="row">
              {svg && <img src={svg} alt={`Deck ${d.id}`} width={180} />}
              <div>
                <h3>{TIERS[d.tier]} Deck #{String(d.id)} {d.retired && "(retired)"}</h3>
                <div>Principal: {d.asset === 0 ? fmtUsd(d.principal) : fmtGold(d.principal)} {ASSETS[d.asset]}</div>
                <div>Escrow available: {fmtUsd(d.available)} tUSD{d.seeded > 0n && " (includes demo seed)"}</div>
                <div>Locked in stake: {fmtUsd(d.locked)} tUSD</div>
                <TxButton
                  label="Checkpoint yield"
                  fnName="checkpoint_yield"
                  disabled={!pubkey || d.retired}
                  onConfirmed={refetch}
                  build={() => buildCheckpointTx(pubkey!, d.id)}
                />
              </div>
            </div>
            <details>
              <summary>Cards</summary>
              {lineup.map((c) => (
                <div key={c.id}>
                  {c.name} · HP {c.hp} ATK {c.atk} DEF {c.def} SPD {c.spd} · {c.ability}: {c.rule}
                  {!c.implemented && <b className="err"> · ability inactive</b>}
                </div>
              ))}
            </details>
            {isAuthority && (
              <details>
                <summary>Seed escrow (protocol authority)</summary>
                <input value={seed} onChange={(e) => setSeed(e.target.value)} /> tUSD
                <TxButton
                  label="Seed escrow from reserve"
                  fnName="seed_escrow"
                  disabled={!pubkey}
                  onConfirmed={() => {
                    refetch();
                    qc.invalidateQueries({ queryKey: ["decks"] });
                  }}
                  build={() => buildSeedEscrowTx(pubkey!, d.id, parseUnitsStr(seed, TUSD_DECIMALS))}
                />
              </details>
            )}
          </div>
        );
      })}
    </Gate>
  );
}

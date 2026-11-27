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
      <h2>Yield rates</h2>
      <p>
        <small>
          Rates track Raydium CLMM APR feeds published to Solana Devnet RateOracle; payouts settle in reserve-funded Devnet tUSD.
        </small>
      </p>
      {TIERS.map((name, tier) => {
        const src = rateSources.find(
          (s) => String(s.tier) === String(tier) || String(s.tier).toLowerCase() === name.toLowerCase()
        );
        const bps = q.data?.ratesBps[tier];
        return (
          <div className="rate-row" key={name}>
            <span>
              <b>{name}</b> ·{" "}
              {src?.live ? (
                <>
                  <a href={src.sourceUrl} target="_blank" rel="noreferrer">
                    {src.source}
                  </a>{" "}
                  ({src.readAt})
                </>
              ) : (
                "demo rate"
              )}
            </span>
            <b className="tabular">{bps === undefined ? "…" : `${(bps / 100).toFixed(2)}% APR`}</b>
          </div>
        );
      })}
      <p>
        <small className="tabular">
          Last update: {q.data?.lastUpdate ? new Date(q.data.lastUpdate * 1000).toLocaleString() : "never"}
          {q.data?.mainnetSlot ? ` · Devnet slot ${q.data.mainnetSlot}` : ""}
          {q.data?.stale ? <b className="err"> · stale</b> : null}
        </small>
      </p>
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
      <h1>Your decks &amp; vault</h1>
      <Rates />
      {decks.length === 0 && (
        <div className="card">
          <p>No minted decks yet. Claim testnet tokens and mint your first deck under Fund &amp; mint.</p>
        </div>
      )}
      {decks.map((d) => {
        const svg = svgFromUri(d.uri);
        const lineup = cards.filter((c) => c.tier === d.tier);
        const seedId = `seed-escrow-${String(d.id)}`;
        return (
          <div className="card" key={String(d.id)}>
            <div className="row" style={{ alignItems: "center" }}>
              {svg && <img src={svg} alt={`Deck ${d.id}`} width={160} height={220} />}
              <div style={{ flex: 1, minWidth: 220 }}>
                <h3>
                  {TIERS[d.tier]} Deck #{String(d.id)} {d.retired && "(retired)"}
                </h3>
                <div className="rate-row">
                  <span>Principal</span>
                  <b>
                    {d.asset === 0 ? fmtUsd(d.principal) : fmtGold(d.principal)} {ASSETS[d.asset]}
                  </b>
                </div>
                <div className="rate-row">
                  <span>Escrow available</span>
                  <b>
                    {fmtUsd(d.available)} tUSD{d.seeded > 0n && " (seeded)"}
                  </b>
                </div>
                <div className="rate-row">
                  <span>Locked in stake</span>
                  <b>{fmtUsd(d.locked)} tUSD</b>
                </div>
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
              <summary>Lineup cards ({lineup.length})</summary>
              {lineup.map((c) => (
                <div className="rate-row" key={c.id}>
                  <span>
                    <b>{c.name}</b> · {c.ability}: {c.rule}
                    {!c.implemented && <b className="err"> · ability inactive</b>}
                  </span>
                  <small>
                    HP {c.hp} · ATK {c.atk} · DEF {c.def} · SPD {c.spd}
                  </small>
                </div>
              ))}
            </details>
            {isAuthority && (
              <details>
                <summary>Seed escrow (protocol authority)</summary>
                <div className="field" style={{ maxWidth: 220, marginTop: 10 }}>
                  <label htmlFor={seedId}>Amount (tUSD)</label>
                  <input id={seedId} inputMode="decimal" value={seed} onChange={(e) => setSeed(e.target.value)} />
                </div>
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

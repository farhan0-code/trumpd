"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate } from "@/components/NotDeployed";
import { TxButton } from "@/components/TxButton";
import { baseConnection } from "@/lib/chain";
import { ASSETS, PROGRAM_ID, TIERS, fmtGold, fmtUsd, getProgram } from "@/lib/contracts";
import { oraclePda } from "@/lib/pda";
import { buildWithdrawDeckTx } from "@/lib/tx";
import { DeckView, useDecks } from "@/lib/useDecks";
import { useSolanaWallet } from "@/lib/wallet";

const ONE_TGOLD = 1_000_000_000n;

function quoteWithdraw(d: DeckView, exit: number, goldPrice: bigint): [bigint, bigint] {
  if (goldPrice <= 0n && exit !== d.asset) return [0n, 0n];
  if (exit === 0) {
    const pOut = d.asset === 0 ? d.principal : (d.principal * goldPrice) / ONE_TGOLD;
    return [pOut, d.available];
  }
  const pOut = d.asset === 1 ? d.principal : (d.principal * ONE_TGOLD) / goldPrice;
  const eOut = (d.available * ONE_TGOLD) / goldPrice;
  return [pOut, eOut];
}

function Row({ d, goldPrice, refetch }: { d: DeckView; goldPrice: bigint; refetch: () => void }) {
  const { pubkey } = useSolanaWallet();
  const [exit, setExit] = useState(d.asset);
  const [slip, setSlip] = useState("1");

  const [pOut, eOut] = quoteWithdraw(d, exit, goldPrice);
  const fmtP = exit === 0 ? fmtUsd : fmtGold;
  const minOut = ((pOut + eOut) * BigInt(Math.round((100 - Number(slip || 0)) * 100))) / 10000n;
  const blocked = d.locked > 0n;
  const exitId = `withdraw-exit-${String(d.id)}`;
  const slipId = `withdraw-slip-${String(d.id)}`;

  return (
    <div className="card">
      <h3>
        {TIERS[d.tier]} Deck #{String(d.id)}
      </h3>
      <div className="field-grid">
        <div className="field">
          <label htmlFor={exitId}>Exit currency</label>
          <select id={exitId} value={exit} onChange={(e) => setExit(+e.target.value)}>
            {ASSETS.map((a, i) => (
              <option key={a} value={i}>
                Exit as {a}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ maxWidth: 180 }}>
          <label htmlFor={slipId}>Slippage tolerance (%)</label>
          <input id={slipId} inputMode="decimal" value={slip} onChange={(e) => setSlip(e.target.value)} />
        </div>
      </div>
      <p className="tabular">
        You receive: <b>{fmtP(pOut)} {ASSETS[exit]}</b> principal + <b>{fmtP(eOut)} {ASSETS[exit]}</b> escrow
      </p>
      {blocked && (
        <p className="err">
          A stake is locked ({fmtUsd(d.locked)} tUSD). Resolve or reclaim the active match first.
        </p>
      )}
      <TxButton
        label="Withdraw all"
        fnName="withdraw_deck"
        disabled={!pubkey || blocked || pOut + eOut === 0n}
        onConfirmed={refetch}
        build={() => buildWithdrawDeckTx(pubkey!, d.id, exit, minOut)}
      />
    </div>
  );
}

export default function Withdraw() {
  const { decks, refetch } = useDecks();
  const qc = useQueryClient();
  const oracleQ = useQuery({
    queryKey: ["oracle-gold-price"],
    refetchInterval: 8000,
    queryFn: async () => {
      const prog = getProgram(baseConnection());
      const o = await (prog.account as any).rateOracle.fetchNullable(oraclePda(PROGRAM_ID));
      return o ? BigInt(o.goldPriceUsd1e6.toString()) : 0n;
    },
  });

  const live = decks.filter((d) => !d.retired);
  const onDone = () => {
    refetch();
    qc.invalidateQueries({ queryKey: ["decks"] });
  };

  return (
    <Gate>
      <h1>Withdraw from vault</h1>
      {live.length === 0 ? (
        <div className="card">
          <p>No active decks available to withdraw.</p>
        </div>
      ) : (
        live.map((d) => <Row key={String(d.id)} d={d} goldPrice={oracleQ.data ?? 0n} refetch={onDone} />)
      )}
    </Gate>
  );
}

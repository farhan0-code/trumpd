"use client";
import { useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate } from "@/components/NotDeployed";
import { TxButton } from "@/components/TxButton";
import { baseConnection } from "@/lib/chain";
import {
  ASSETS,
  PROGRAM_ID,
  TGOLD_DECIMALS,
  TIERS,
  TUSD_DECIMALS,
  fmtGold,
  fmtUsd,
  getProgram,
  parseUnitsStr,
} from "@/lib/contracts";
import { ataAddress, claimPda, oraclePda } from "@/lib/pda";
import { buildDepositDeckTx, buildFaucetDripTx, mintForAsset } from "@/lib/tx";
import { useSolanaWallet } from "@/lib/wallet";

const BLURB = [
  "Raydium USDC/USDT CLMM position",
  "Raydium WSOL/USDC 0.02% position",
  "Raydium WSOL/USDC 0.04% position",
];

export default function Deposit() {
  const { pubkey, address } = useSolanaWallet();
  const qc = useQueryClient();
  const [asset, setAsset] = useState(0);
  const [tier, setTier] = useState(0);
  const [amt, setAmt] = useState("10");

  const tokenKey = ASSETS[asset];
  const dec = asset === 0 ? TUSD_DECIMALS : TGOLD_DECIMALS;

  const q = useQuery({
    queryKey: ["deposit-state", address, asset],
    refetchInterval: 5000,
    queryFn: async () => {
      const conn = baseConnection();
      const prog = getProgram(conn, pubkey);
      const oracle = await (prog.account as any).rateOracle.fetchNullable(oraclePda(PROGRAM_ID));
      let bal = 0n;
      let lastClaim = 0;
      if (pubkey) {
        const mint = mintForAsset(asset);
        const userAta = ataAddress(pubkey, mint);
        try {
          const tb = await conn.getTokenAccountBalance(userAta, "confirmed");
          bal = BigInt(tb.value.amount);
        } catch {}
        const claim = await (prog.account as any).claimState.fetchNullable(
          claimPda(pubkey, mint, PROGRAM_ID)
        );
        if (claim) lastClaim = Number(claim.lastClaim.toString());
      }
      return {
        goldPrice: oracle ? BigInt(oracle.goldPriceUsd1e6.toString()) : 0n,
        ratesBps: oracle ? (oracle.ratesBps as number[]).map(Number) : [0, 0, 0],
        bal,
        lastClaim,
      };
    },
  });

  const amount = parseUnitsStr(amt, dec);
  const wait = q.data?.lastClaim ? q.data.lastClaim + 86400 - Math.floor(Date.now() / 1000) : 0;
  const fmt = asset === 0 ? fmtUsd : fmtGold;
  const refetch = () => qc.invalidateQueries({ queryKey: ["deposit-state"] });

  return (
    <Gate>
      <h1>Fund and mint deck</h1>
      <div className="card">
        <h2>1. Claim Devnet test tokens</h2>
        <p className="tabular">
          tUSD and tGOLD are Solana Devnet SPL tokens, claimable once per 24h. Current balance:{" "}
          <b>
            {fmt(q.data?.bal ?? 0n)} {tokenKey}
          </b>
        </p>
        <div className="field" style={{ maxWidth: 220 }}>
          <label htmlFor="faucet-asset">Token to claim</label>
          <select id="faucet-asset" value={asset} onChange={(e) => setAsset(+e.target.value)}>
            {ASSETS.map((a, i) => (
              <option key={a} value={i}>
                {a}
              </option>
            ))}
          </select>
        </div>
        {wait > 0 && (
          <p className="tabular">
            <small>Next claim available in {Math.ceil(wait / 3600)}h</small>
          </p>
        )}
        <TxButton
          label={`Claim ${tokenKey}`}
          fnName="faucet_drip"
          disabled={!pubkey || wait > 0}
          onConfirmed={refetch}
          build={() => buildFaucetDripTx(pubkey ?? PublicKey.default, asset)}
        />
      </div>

      <div className="card">
        <h2>2. Deposit and mint a Token-2022 Deck</h2>
        <p className="tabular">
          Oracle rate: <b>{((q.data?.ratesBps[tier] ?? 0) / 100).toFixed(2)}% APR</b>. Yield accrues in tUSD from the reserve. Minimum 10 tUSD
          {asset === 1 && q.data?.goldPrice
            ? ` (tGOLD valued at ${fmtUsd(q.data.goldPrice)} tUSD per tGOLD)`
            : ""}
          .
        </p>
        <div className="row" role="radiogroup" aria-label="Deck tier">
          {TIERS.map((t, i) => (
            <button
              type="button"
              key={t}
              className={`tier-choice ${tier === i ? "selected" : ""}`}
              onClick={() => setTier(i)}
            >
              <b>{t}</b>
              <small>{BLURB[i]}</small>
            </button>
          ))}
        </div>
        <div className="field" style={{ maxWidth: 260 }}>
          <label htmlFor="deposit-amount">Deposit amount ({tokenKey})</label>
          <input
            id="deposit-amount"
            value={amt}
            onChange={(e) => setAmt(e.target.value)}
            inputMode="decimal"
          />
        </div>
        <TxButton
          label="Deposit & mint deck"
          fnName="deposit_deck"
          disabled={!pubkey || amount === 0n}
          onConfirmed={() => {
            refetch();
            qc.invalidateQueries({ queryKey: ["decks"] });
          }}
          build={() => buildDepositDeckTx(pubkey!, tier, asset, amount)}
        />
      </div>
    </Gate>
  );
}

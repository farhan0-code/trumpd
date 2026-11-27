"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gate } from "@/components/NotDeployed";
import { TxButton } from "@/components/TxButton";
import { baseConnection, solscanMainnetAddr } from "@/lib/chain";
import {
  PROGRAM_ID,
  TGOLD_DECIMALS,
  TLP_DECIMALS,
  TUSD_DECIMALS,
  fmtGold,
  fmtUnits,
  fmtUsd,
  formatUnitsStr,
  getProgram,
  liq,
  parseUnitsStr,
} from "@/lib/contracts";
import { ataAddress, lpMintPda, poolPda, tgoldMintPda, tusdMintPda } from "@/lib/pda";
import { buildAddLiquidityTx, buildRemoveLiquidityTx, buildSwapTx } from "@/lib/tx";
import { useSolanaWallet } from "@/lib/wallet";
import { explorerAddr } from "@/lib/chain";

const u = (v: bigint | number, d: number) => fmtUnits(v, d);
const slipMin = (v: bigint, slip: string) => (v * BigInt(Math.round((100 - Number(slip || 0)) * 100))) / 10000n;

export default function Pool() {
  const { pubkey, address } = useSolanaWallet();
  const qc = useQueryClient();
  const [slip, setSlip] = useState("1");
  const [tusd, setTusd] = useState("100");
  const [gold, setGold] = useState("0.0285");
  const [swapAsset, setSwapAsset] = useState(0);
  const [swapIn, setSwapIn] = useState("10");
  const [shares, setShares] = useState("");

  const pPda = poolPda(PROGRAM_ID);

  const q = useQuery({
    queryKey: ["pool-state", address],
    refetchInterval: 6000,
    queryFn: async () => {
      const conn = baseConnection();
      const prog = getProgram(conn, pubkey);
      const pool = await (prog.account as any).liquidityPool.fetchNullable(pPda);
      const rT = pool ? BigInt(pool.reserveTusd.toString()) : 0n;
      const rG = pool ? BigInt(pool.reserveTgold.toString()) : 0n;
      const totalLp = pool ? BigInt(pool.totalLp.toString()) : 0n;
      let userLp = 0n;
      let userTusd = 0n;
      let userGold = 0n;
      if (pubkey) {
        for (const [mint, setter] of [
          [lpMintPda(PROGRAM_ID), (v: bigint) => (userLp = v)],
          [tusdMintPda(PROGRAM_ID), (v: bigint) => (userTusd = v)],
          [tgoldMintPda(PROGRAM_ID), (v: bigint) => (userGold = v)],
        ] as const) {
          try {
            const tb = await conn.getTokenAccountBalance(ataAddress(pubkey, mint), "confirmed");
            setter(BigInt(tb.value.amount));
          } catch {}
        }
      }
      const pT = totalLp > 0n ? (userLp * rT) / totalLp : 0n;
      const pG = totalLp > 0n ? (userLp * rG) / totalLp : 0n;
      return { rT, rG, totalLp, userLp, userTusd, userGold, pT, pG };
    },
  });

  const rT = q.data?.rT ?? 0n;
  const rG = q.data?.rG ?? 0n;
  const pS = q.data?.userLp ?? 0n;
  const pT = q.data?.pT ?? 0n;
  const pG = q.data?.pG ?? 0n;

  const tIn = parseUnitsStr(tusd, TUSD_DECIMALS);
  const gIn = parseUnitsStr(gold, TGOLD_DECIMALS);
  const gOptimal = rT > 0n ? (tIn * rG) / rT : gIn;
  const [useT, useG] = gOptimal <= gIn ? [tIn, gOptimal] : [rG > 0n ? (gIn * rT) / rG : tIn, gIn];

  const sDec = swapAsset === 0 ? TUSD_DECIMALS : TGOLD_DECIMALS;
  const sAmt = parseUnitsStr(swapIn, sDec);
  const out = (() => {
    if (sAmt <= 0n || rT <= 0n || rG <= 0n) return 0n;
    const rIn = swapAsset === 0 ? rT : rG;
    const rOut = swapAsset === 0 ? rG : rT;
    const amtFee = sAmt * 997n;
    return (amtFee * rOut) / (rIn * 1000n + amtFee);
  })();

  const shAmt = parseUnitsStr(shares, TLP_DECIMALS);
  const rmT = pS > 0n ? (pT * shAmt) / pS : 0n;
  const rmG = pS > 0n ? (pG * shAmt) / pS : 0n;
  const refetch = () => qc.invalidateQueries({ queryKey: ["pool-state"] });
  const mr = liq;

  return (
    <Gate>
      <div className="card warn">
        Testnet tokens only. Pool swap fees (0.3%) stay directly in reserves, so there is nothing to claim and no APR is shown.
      </div>
      <div className="card">
        <h2>Devnet AMM pool (tUSD / tGOLD)</h2>
        <p>
          <a href={explorerAddr(pPda.toBase58())} target="_blank" rel="noreferrer">Pool PDA</a> · reserves:{" "}
          {u(rT, TUSD_DECIMALS)} tUSD / {u(rG, TGOLD_DECIMALS)} tGOLD
        </p>
        <p>
          Your position: {u(pS, TLP_DECIMALS)} LP shares ≈ {u(pT, TUSD_DECIMALS)} tUSD +{" "}
          {u(pG, TGOLD_DECIMALS)} tGOLD (wallet: {u(q.data?.userTusd ?? 0n, TUSD_DECIMALS)} tUSD /{" "}
          {u(q.data?.userGold ?? 0n, TGOLD_DECIMALS)} tGOLD)
        </p>
        <label>Slippage <input size={3} value={slip} onChange={(e) => setSlip(e.target.value)} />%</label>
      </div>

      <div className="card">
        <h3>1. Add liquidity</h3>
        <input value={tusd} onChange={(e) => setTusd(e.target.value)} /> tUSD{" "}
        <input value={gold} onChange={(e) => setGold(e.target.value)} /> tGOLD
        <p><small>At the pool ratio this adds {u(useT, TUSD_DECIMALS)} tUSD and {u(useG, TGOLD_DECIMALS)} tGOLD.</small></p>
        <TxButton
          label="Add liquidity"
          fnName="add_liquidity"
          disabled={!pubkey || tIn === 0n || gIn === 0n}
          onConfirmed={refetch}
          build={() => buildAddLiquidityTx(pubkey!, tIn, gIn, slipMin(useT, slip), slipMin(useG, slip))}
        />
      </div>

      <div className="card">
        <h3>2. Swap</h3>
        <select value={swapAsset} onChange={(e) => setSwapAsset(+e.target.value)}>
          <option value={0}>tUSD → tGOLD</option>
          <option value={1}>tGOLD → tUSD</option>
        </select>{" "}
        <input value={swapIn} onChange={(e) => setSwapIn(e.target.value)} />
        <p>
          Expected out: {swapAsset === 0 ? `${fmtGold(out)} tGOLD` : `${fmtUsd(out)} tUSD`} · min after slippage{" "}
          {swapAsset === 0 ? fmtGold(slipMin(out, slip)) : fmtUsd(slipMin(out, slip))}
        </p>
        <TxButton
          label="Swap"
          fnName="swap"
          disabled={!pubkey || sAmt === 0n || out === 0n}
          onConfirmed={refetch}
          build={() => buildSwapTx(pubkey!, swapAsset, sAmt, slipMin(out, slip))}
        />
      </div>

      <div className="card">
        <h3>3. Remove liquidity</h3>
        <input placeholder="LP shares" value={shares} onChange={(e) => setShares(e.target.value)} />{" "}
        <button className="ghost" onClick={() => setShares(formatUnitsStr(pS, TLP_DECIMALS))}>max</button>
        <p>≈ {u(rmT, TUSD_DECIMALS)} tUSD + {u(rmG, TGOLD_DECIMALS)} tGOLD</p>
        <TxButton
          label="Remove liquidity"
          fnName="remove_liquidity"
          disabled={!pubkey || shAmt === 0n || shAmt > pS}
          onConfirmed={refetch}
          build={() => buildRemoveLiquidityTx(pubkey!, shAmt, slipMin(rmT, slip), slipMin(rmG, slip))}
        />
      </div>

      {mr?.live && (
        <div className="card">
          <h3>Gold reference feed (Devnet pool uses test tUSD / tGOLD)</h3>
          <p>
            feed: {String(mr.source)} ·{" "}
            <a href={solscanMainnetAddr(String(mr.sourceContract))} target="_blank" rel="noreferrer">
              pool {String(mr.sourceContract).slice(0, 8)}…
            </a>
          </p>
          <p>
            Gold price: {(Number(mr.usdPerGold1e6) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 })} USD ·
            reserves {u(BigInt(mr.goldReserve), Number(mr.goldDecimals))} PAXG /{" "}
            {u(BigInt(mr.quoteReserve), Number(mr.quoteDecimals))} USDC · 24h volume $
            {Number(mr.volume24hUsd ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}
          </p>
          <p>
            <small>
              Read at {String(mr.readAt)} (Solana Devnet slot {String(mr.mainnetSlot)}). {String(mr.note)}
            </small>
          </p>
        </div>
      )}
    </Gate>
  );
}

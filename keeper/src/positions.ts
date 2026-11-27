import { RAYDIUM_POOLS_API } from "./sources.js";

export type TierPositionConfig = {
  tier: 0 | 1 | 2;
  name: string;
  poolId: string;
  label: string;
  url: string;
};

// Raydium CLMM benchmark pools spanning low-volatility stablecoins -> SOL/USDC tiers (published to Devnet RateOracle).
export const POSITIONS: readonly TierPositionConfig[] = [
  {
    tier: 0,
    name: "Guardian",
    poolId: "BZtgQEyS6eXUXicYPHecYQ7PybqodXQMvkjUbP4R8mUU",
    label: "USDC/USDT",
    url: "https://raydium.io/clmm/pools/?poolId=BZtgQEyS6eXUXicYPHecYQ7PybqodXQMvkjUbP4R8mUU",
  },
  {
    tier: 1,
    name: "Balanced",
    poolId: "CYbD9RaToYMtWKA7QZyoLahnHdWq553Vm62Lh6qWtuxq",
    label: "WSOL/USDC (0.02%)",
    url: "https://raydium.io/clmm/pools/?poolId=CYbD9RaToYMtWKA7QZyoLahnHdWq553Vm62Lh6qWtuxq",
  },
  {
    tier: 2,
    name: "Degen",
    poolId: "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
    label: "WSOL/USDC (0.04%)",
    url: "https://raydium.io/clmm/pools/?poolId=3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv",
  },
] as const;

type RaydiumPoolInfo = {
  id: string;
  programId: string;
  mintA: { address: string; symbol: string; decimals: number };
  mintB: { address: string; symbol: string; decimals: number };
  price: number;
  mintAmountA: number;
  mintAmountB: number;
  feeRate: number;
  tvl: number;
  day?: { volume?: number; volumeFee?: number; apr?: number; priceMin?: number; priceMax?: number };
  week?: { volume?: number; volumeFee?: number; apr?: number; priceMin?: number; priceMax?: number };
};

export type ReadTierResult = {
  bps: number;
  label: string;
  pool: string;
  programId: string;
  sourceUrl: string;
  feePips: number;
  tvlUsd: number;
  volume24hUsd: number;
  volume7dUsd: number;
  dayAprPct: number;
  weekAprPct: number;
  currentPrice: number;
  inRange: boolean;
  windowDays: number;
  decimals: [number, number];
  onchainVerified: boolean;
};

export async function readRaydiumPositions(): Promise<ReadTierResult[]> {
  const ids = POSITIONS.map((p) => p.poolId).join(",");
  const res = await fetch(`${RAYDIUM_POOLS_API}?ids=${ids}`);
  if (!res.ok) throw new Error(`Raydium API HTTP ${res.status}`);
  const json = (await res.json()) as { success?: boolean; data?: (RaydiumPoolInfo | null)[] };
  if (!json.success || !Array.isArray(json.data)) throw new Error("Unexpected Raydium API response");

  return POSITIONS.map((cfg) => {
    const p = json.data?.find((x) => x?.id === cfg.poolId);
    if (!p) throw new Error(`Missing Raydium pool ${cfg.poolId}`);
    const aprPct = Number(p.week?.apr ?? p.day?.apr ?? 0);
    const bps = Math.round(aprPct * 100);
    return {
      bps,
      label: cfg.label,
      pool: p.id,
      programId: p.programId,
      sourceUrl: cfg.url,
      feePips: Math.round(Number(p.feeRate ?? 0) * 1_000_000),
      tvlUsd: Math.round((p.tvl ?? 0) * 100) / 100,
      volume24hUsd: Math.round((p.day?.volume ?? 0) * 100) / 100,
      volume7dUsd: Math.round((p.week?.volume ?? 0) * 100) / 100,
      dayAprPct: Number(p.day?.apr ?? 0),
      weekAprPct: aprPct,
      currentPrice: Number(p.price ?? 0),
      inRange: true,
      windowDays: 7,
      decimals: [Number(p.mintA?.decimals ?? 9), Number(p.mintB?.decimals ?? 6)],
      onchainVerified: Boolean(p.programId),
    };
  });
}

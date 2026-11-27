/** Oracle clamp, 0 to 50% APR. */
export function clampBps(bps: number): number {
  return Math.min(Math.max(Math.round(bps), 0), 5000);
}

/** Rejects a bad gold USD read (in 1e6 micro-USD per whole 1 oz gold token) before it reaches RateOracle. */
export function assertSaneGold(price1e6: bigint): void {
  if (price1e6 < 1_000_000_000n || price1e6 > 20_000_000_000n) {
    throw new Error(`gold price out of range: ${price1e6}`);
  }
}

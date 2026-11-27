import { AnchorProvider, BN, Program, type Idl } from "@coral-xyz/anchor";
import { type Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import idlJson from "./shared/idl.json";
import addressesJson from "./shared/addresses.json";
import cardsJson from "./shared/cards.json";
import liqJson from "./shared/liquidity-source.json";
import rateSourcesJson from "./shared/rate-sources.json";

export const A = addressesJson as unknown as Record<string, any>;
export const DEFAULT_PROGRAM_ID = "AbjKEpNS369UgcipakpVZVTSkLyL4NLMFVWYzhbcfPFz";
export const PROGRAM_ID = new PublicKey(A.programId || DEFAULT_PROGRAM_ID);
export const deployed = Boolean(A.deployed && A.programId && A.config);

export const TUSD_DECIMALS = 6;
export const TGOLD_DECIMALS = 9;
export const TLP_DECIMALS = 9;

export const ZERO_PUBKEY = PublicKey.default.toBase58();
export const IDL = idlJson as Idl;

export type Card = {
  id: number;
  tier: number;
  name: string;
  assetClass: string;
  hp: number;
  atk: number;
  def: number;
  spd: number;
  ability: string;
  rule: string;
  implemented: boolean;
};

export const cards = (cardsJson as { cards: Card[] }).cards;

export type RateSourceEntry = {
  tier: number | string;
  name?: string;
  bps: number;
  live: boolean;
  source: string;
  sourceContract?: string;
  sourceUrl: string;
  note?: string;
  tvlUsd?: number;
  volume24hUsd?: number;
  inRange?: boolean;
  readAt: string;
  mainnetSlot?: string;
};

export const rateSources = rateSourcesJson as RateSourceEntry[];
export const liq = liqJson as Record<string, any>;

export const TIERS = ["Guardian", "Balanced", "Degen"] as const;
export const ASSETS = ["tUSD", "tGOLD"] as const;
export const STATUS = [
  "Open",
  "Accepted",
  "VRF Pending",
  "Cranking (TEE)",
  "Battle Done",
  "Settled",
  "Expired",
  "Reclaimed",
] as const;

export const fmtUnits = (v: bigint | number | BN, decimals: number, maxFrac = 4) => {
  const n = typeof v === "bigint" ? Number(v) : BN.isBN(v) ? Number(v.toString()) : Number(v);
  return (n / 10 ** decimals).toLocaleString(undefined, { maximumFractionDigits: maxFrac });
};

export const fmtUsd = (v: bigint | number | BN) => fmtUnits(v, TUSD_DECIMALS);
export const fmtGold = (v: bigint | number | BN) => fmtUnits(v, TGOLD_DECIMALS);
export const fmtLp = (v: bigint | number | BN) => fmtUnits(v, TLP_DECIMALS);

export function parseUnitsStr(value: string, decimals: number): bigint {
  const clean = value.trim();
  if (!clean || !/^\d+(\.\d*)?$/.test(clean)) return 0n;
  const [whole, frac = ""] = clean.split(".");
  const padded = (frac + "0".repeat(decimals)).slice(0, decimals);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || "0");
}

export function formatUnitsStr(value: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const frac = (value % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function isValidSolanaAddress(s: string): boolean {
  try {
    new PublicKey(s);
    return true;
  } catch {
    return false;
  }
}

export function getProgram(connection: Connection, signerKey?: PublicKey): Program<Idl> {
  const pk = signerKey ?? Keypair.generate().publicKey;
  const dummyWallet = {
    publicKey: pk,
    signTransaction: async <T extends Transaction>(tx: T) => tx,
    signAllTransactions: async <T extends Transaction>(txs: T[]) => txs,
  } as any;
  const provider = new AnchorProvider(connection, dummyWallet, { commitment: "confirmed" });
  return new Program({ ...(IDL as any), address: PROGRAM_ID.toBase58() } as Idl, provider);
}

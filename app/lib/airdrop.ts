import { PublicKey } from "@solana/web3.js";

export const AIRDROP_LAMPORTS = 1_000_000_000; // 1 Devnet SOL: enough for deck rent and a full play session
export const AIRDROP_MIN_BALANCE = 500_000_000; // top up anything below 0.5 SOL
export const AIRDROP_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export type AirdropDecision =
  | { funded: true }
  | { funded: false; reason: "has gas" | "cooldown"; retryAfterMs?: number };

export function parseAirdropRequest(input: unknown): { address: string } | { error: string } {
  const address = (input as { address?: unknown } | null)?.address;
  if (typeof address !== "string" || !address.trim()) {
    return { error: "A Solana address is required." };
  }
  try {
    return { address: new PublicKey(address).toBase58() };
  } catch {
    return { error: "Enter a valid Solana Devnet address." };
  }
}

export function airdropDecision({
  balance,
  lastSentAt,
  now,
}: {
  balance: number;
  lastSentAt?: number;
  now: number;
}): AirdropDecision {
  if (balance >= AIRDROP_MIN_BALANCE) return { funded: false, reason: "has gas" };
  if (lastSentAt && now - lastSentAt < AIRDROP_COOLDOWN_MS) {
    return { funded: false, reason: "cooldown", retryAfterMs: AIRDROP_COOLDOWN_MS - (now - lastSentAt) };
  }
  return { funded: true };
}

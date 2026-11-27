import { Keypair } from "@solana/web3.js";
import bs58 from "bs58";

export const LOCAL_WALLET_KEY = "trumpd.devnetWalletSecret";

export type DevnetWallet = {
  address: string;
  keypair: Keypair;
};

/** Creates a browser-only keypair used for the Devnet demo. It never leaves the device. */
export function createDevnetWallet(): DevnetWallet {
  const keypair = Keypair.generate();
  return { address: keypair.publicKey.toBase58(), keypair };
}

export function encodeSecret(secretKey: Uint8Array): string {
  return bs58.encode(secretKey);
}

export function decodeSecret(encoded: string): Uint8Array {
  const secret = bs58.decode(encoded);
  if (secret.length !== 64) throw new Error("Invalid Devnet wallet secret.");
  return secret;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** Solana CLI-compatible recovery file, downloaded by the wallet panel. */
export function walletFile(keypair: Keypair): string {
  return JSON.stringify(Array.from(keypair.secretKey));
}

/** Browser storage is localStorage on purpose: this is a disposable Devnet wallet, not a mainnet vault. */
export function loadStoredWallet(): DevnetWallet | null {
  try {
    const encoded = localStorage.getItem(LOCAL_WALLET_KEY);
    if (!encoded) return null;
    const keypair = Keypair.fromSecretKey(decodeSecret(encoded));
    return { keypair, address: keypair.publicKey.toBase58() };
  } catch {
    return null;
  }
}

export function storeWallet(keypair: Keypair): void {
  localStorage.setItem(LOCAL_WALLET_KEY, encodeSecret(keypair.secretKey));
}

export function forgetStoredWallet(): void {
  localStorage.removeItem(LOCAL_WALLET_KEY);
}

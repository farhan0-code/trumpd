import "./polyfills";
import { Connection, PublicKey } from "@solana/web3.js";

export const SOLANA_CLUSTER = "devnet";
export const SOLANA_RPC = "https://rpc.magicblock.app/devnet";
export const SOLANA_MAINNET_EXPLORER = "https://solscan.io";
export const MAGIC_ROUTER_RPC = "https://devnet-router.magicblock.app";
export const MAGIC_TEE_RPC = "https://devnet-tee.magicblock.app";

export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
export const DEFAULT_EPHEMERAL_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
export const DELEGATION_PROGRAM_ID = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
export const MAGIC_PROGRAM_ID = new PublicKey("Magic11111111111111111111111111111111111111");
export const MAGIC_CONTEXT_ID = new PublicKey("MagicContext1111111111111111111111111111111");
export const PERMISSION_PROGRAM_ID = new PublicKey("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
export const EPHEMERAL_VAULT_ID = new PublicKey("MagicVau1t999999999999999999999999999999999");
export const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
export const CRANK_PROGRAM_ID = new PublicKey("Crank11111111111111111111111111111111111111");
export const SESSION_PROGRAM_ID = new PublicKey("KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");

let _baseConn: Connection | undefined;
let _routerConn: Connection | undefined;

export function baseConnection(): Connection {
  return (_baseConn ??= new Connection(SOLANA_RPC, "confirmed"));
}

export function routerConnection(): Connection {
  return (_routerConn ??= new Connection(MAGIC_ROUTER_RPC, "confirmed"));
}

export function teeConnection(token?: string): Connection {
  const url = token ? `${MAGIC_TEE_RPC}?token=${encodeURIComponent(token)}` : MAGIC_TEE_RPC;
  return new Connection(url, "confirmed");
}

export const explorerTx = (sig: string, target: "l1" | "tee" | "er" = "l1") =>
  target === "l1"
    ? `https://explorer.solana.com/tx/${sig}?cluster=devnet`
    : `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(
        target === "tee" ? MAGIC_TEE_RPC : MAGIC_ROUTER_RPC
      )}`;

export const explorerAddr = (addr: string, target: "l1" | "tee" | "er" = "l1") =>
  target === "l1"
    ? `https://explorer.solana.com/address/${addr}?cluster=devnet`
    : `https://explorer.solana.com/address/${addr}?cluster=custom&customUrl=${encodeURIComponent(
        target === "tee" ? MAGIC_TEE_RPC : MAGIC_ROUTER_RPC
      )}`;

export const solscanMainnetAddr = (addr: string) => `${SOLANA_MAINNET_EXPLORER}/account/${addr}`;

"use client";
import { useQuery } from "@tanstack/react-query";
import { PublicKey } from "@solana/web3.js";
import { baseConnection } from "./chain";
import { PROGRAM_ID } from "./contracts";
import { ataAddress } from "./pda";
import { mintForAsset } from "./tx";
import { useSolanaWallet } from "./wallet";

export type WalletBalances = {
  sol: number;
  tusd: bigint;
  tgold: bigint;
};

async function readBalance(owner: PublicKey, asset: number): Promise<bigint> {
  try {
    const result = await baseConnection().getTokenAccountBalance(
      ataAddress(owner, mintForAsset(asset)),
      "confirmed"
    );
    return BigInt(result.value.amount);
  } catch {
    return 0n;
  }
}

export function useBalances() {
  const { address, pubkey } = useSolanaWallet();
  const query = useQuery({
    queryKey: ["balances", address],
    enabled: Boolean(pubkey),
    refetchInterval: 12_000,
    queryFn: async (): Promise<WalletBalances> => {
      const conn = baseConnection();
      const [sol, tusd, tgold] = await Promise.all([
        conn.getBalance(pubkey!, "confirmed"),
        readBalance(pubkey!, 0),
        readBalance(pubkey!, 1),
      ]);
      return { sol: sol / 1e9, tusd, tgold };
    },
  });
  return {
    balances: query.data ?? { sol: 0, tusd: 0n, tgold: 0n },
    loading: query.isLoading,
    refetch: query.refetch,
  };
}

export const PROGRAM_FOR_BALANCES = PROGRAM_ID;

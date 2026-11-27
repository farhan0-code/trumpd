"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { Tracker } from "@/components/Tracker";
import { WalletProvider } from "@/lib/wallet";

/** Pure Wallet Standard Solana provider — zero Privy credentials or server environment variables required. */
export function Providers({ children }: { children: React.ReactNode }) {
  const [qc] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={qc}>
      <WalletProvider>
        <Tracker />
        {children}
      </WalletProvider>
    </QueryClientProvider>
  );
}

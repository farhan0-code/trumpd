"use client";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { useSolanaWallet } from "@/lib/wallet";

export function ConnectBar() {
  const { address, isConnected, openWalletModal, logout } = useSolanaWallet();
  return (
    <header className="bar">
      <Link href="/" className="brand">{BRAND}</Link>
      <nav>
        <Link href="/deposit">Deposit</Link>
        <Link href="/decks">Decks</Link>
        <Link href="/arena">Arena</Link>
        <Link href="/pool">Pool</Link>
        <Link href="/withdraw">Withdraw</Link>
      </nav>
      {isConnected ? (
        <button className="ghost" onClick={() => logout()}>{address!.slice(0, 5)}…{address!.slice(-4)}</button>
      ) : (
        <button onClick={openWalletModal}>Connect wallet</button>
      )}
    </header>
  );
}

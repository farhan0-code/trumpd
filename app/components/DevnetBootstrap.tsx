"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Coins, RefreshCw, X } from "lucide-react";
import { useBalances } from "@/lib/useBalances";
import { useSolanaWallet } from "@/lib/wallet";

type FundState = "idle" | "funding" | "funded" | "cooldown" | "error";

/** Runs once for a newly created browser wallet: claims Devnet SOL so rent/fees never block onboarding. */
export function DevnetBootstrap() {
  const { address, isLocalWallet } = useSolanaWallet();
  const { balances, loading, refetch } = useBalances();
  const [state, setState] = useState<FundState>("idle");
  const [message, setMessage] = useState("");
  const [dismissed, setDismissed] = useState(false);
  const running = useRef(false);

  const fund = useCallback(async () => {
    if (!address || running.current) return;
    running.current = true;
    setState("funding");
    setMessage("");
    try {
      const response = await fetch("/api/starter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 429 || result.reason === "cooldown") {
        setState("cooldown");
        setMessage(result.retryAfterMs ? `Faucet cooling down · retry in ${Math.ceil(result.retryAfterMs / 3_600_000)}h` : "Faucet cooling down");
      } else if (!response.ok || result.error) {
        throw new Error(result.error || "Airdrop did not complete.");
      } else if (result.funded) {
        localStorage.setItem(`trumpd.funded.${address}`, "1");
        setState("funded");
        for (let i = 0; i < 8; i++) {
          await new Promise((resolve) => setTimeout(resolve, 750));
          const next = await refetch();
          if ((next.data?.sol ?? 0) >= 0.5) break;
        }
      } else {
        setState("idle");
      }
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Airdrop failed.");
    } finally {
      running.current = false;
    }
  }, [address, refetch]);

  useEffect(() => {
    if (!isLocalWallet || !address || loading || dismissed || running.current) return;
    if (balances.sol >= 0.5) return;
    if (localStorage.getItem(`trumpd.funded.${address}`)) return;
    void fund();
  }, [isLocalWallet, address, loading, balances.sol, dismissed, fund]);

  if (!isLocalWallet || dismissed || loading) return null;
  if (state === "idle" && balances.sol >= 0.5) return null;
  if (state === "funding" || state === "funded" || state === "error") {
    return (
      <aside className={`devnet-banner ${state}`} role="status">
        <span className="devnet-banner-icon">{state === "funded" ? <Check size={16} /> : <Coins size={16} />}</span>
        <div>
          <b>{state === "funded" ? "1 Devnet SOL landed." : state === "error" ? "Airdrop paused." : "Funding your Devnet pass…"}</b>
          <span>
            {state === "funded"
              ? "Gas is ready. Open your free pack to mint a playable deck."
              : state === "error"
                ? message
                : "Sending gas for rent and transactions. No real SOL is involved."}
          </span>
        </div>
        {state === "funded" ? (
          <Link href="/play?mode=practice" className="devnet-banner-action">Open free pack <ArrowUpRight size={14} /></Link>
        ) : state === "error" ? (
          <button className="devnet-banner-action" onClick={() => void fund()}><RefreshCw size={13} /> Retry</button>
        ) : (
          <span className="devnet-spinner" aria-hidden="true" />
        )}
        <button type="button" className="devnet-banner-close" aria-label="Dismiss funding notice" onClick={() => setDismissed(true)}><X size={14} aria-hidden="true" /></button>
      </aside>
    );
  }
  return null;
}

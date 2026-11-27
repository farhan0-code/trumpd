"use client";
import { useState } from "react";
import type { Connection, Transaction } from "@solana/web3.js";
import { baseConnection, explorerTx, teeConnection } from "@/lib/chain";
import { track } from "@/lib/track";
import { useSolanaWallet } from "@/lib/wallet";

/** All Solana writes go through this: wallet sign -> confirm -> Explorer link. */
export function TxButton({
  label,
  fnName,
  build,
  connection,
  target = "l1",
  disabled,
  onConfirmed,
}: {
  label: string;
  fnName?: string;
  build: () => Promise<Transaction>;
  connection?: Connection;
  target?: "l1" | "tee" | "er";
  disabled?: boolean;
  onConfirmed?: (sig: string) => void;
}) {
  const { sendTx, address } = useSolanaWallet();
  const [busy, setBusy] = useState(false);
  const [sig, setSig] = useState<string | undefined>();
  const [err, setErr] = useState<string | undefined>();

  async function submit() {
    setBusy(true);
    setErr(undefined);
    setSig(undefined);
    try {
      const conn = connection ?? (target === "tee" ? teeConnection() : baseConnection());
      const signature = await sendTx(build, conn);
      setSig(signature);
      track("tx", { label, fn: fnName ?? label, hash: signature });
      onConfirmed?.(signature);
    } catch (e) {
      const msg = e instanceof Error ? e.message.split("\n")[0] : String(e);
      setErr(msg);
      track("tx_error", { label, fn: fnName ?? label, message: msg.slice(0, 160) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tx">
      <button type="button" disabled={disabled || busy || !address} onClick={submit}>
        {busy ? "Confirm in wallet…" : label}
      </button>
      {sig && (
        <a href={explorerTx(sig, target)} target="_blank" rel="noreferrer" aria-live="polite">
          ✓ Confirmed · view on explorer
        </a>
      )}
      {err && <p className="err" aria-live="polite">{err}</p>}
    </div>
  );
}

"use client";
import "./polyfills";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import { DEPRECATED_getWallets, getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import nacl from "tweetnacl";
import { baseConnection } from "./chain";
import {
  createDevnetWallet,
  forgetStoredWallet,
  loadStoredWallet,
  shortAddress,
  storeWallet,
  walletFile,
  type DevnetWallet,
} from "./devnetWallet";

type ConnectFeature = {
  connect: (input?: { silent?: boolean }) => Promise<{ accounts: readonly WalletAccount[] }>;
};
type DisconnectFeature = { disconnect: () => Promise<void> };
type EventsFeature = {
  on: (event: "change", listener: (properties: { accounts?: readonly WalletAccount[] }) => void) => () => void;
};
type SignTxFeature = {
  signTransaction: (
    ...inputs: { account: WalletAccount; chain: string; transaction: Uint8Array }[]
  ) => Promise<readonly { signedTransaction: Uint8Array }[]>;
};
type SignAndSendTxFeature = {
  signAndSendTransaction: (
    ...inputs: { account: WalletAccount; chain: string; transaction: Uint8Array }[]
  ) => Promise<readonly { signature: Uint8Array }[]>;
};
type SignMsgFeature = {
  signMessage: (
    ...inputs: { account: WalletAccount; message: Uint8Array }[]
  ) => Promise<readonly { signature: Uint8Array }[]>;
};

export type LegacyWalletOption = {
  name: string;
  provider: any;
};

export type WalletCtx = {
  ready: boolean;
  authenticated: boolean;
  isConnected: boolean;
  address?: string;
  pubkey?: PublicKey;
  walletName?: string;
  availableWallets: Wallet[];
  legacyProviders: LegacyWalletOption[];
  isLocalWallet: boolean;
  walletModalOpen: boolean;
  connectingWallet: string | null;
  walletError: string;
  openWalletModal: () => void;
  closeWalletModal: () => void;
  clearWalletError: () => void;
  refreshWallets: () => void;
  connectWallet: (wallet: Wallet) => Promise<void>;
  connectLegacy: (option: LegacyWalletOption) => Promise<void>;
  connectLocalWallet: () => void;
  exportLocalWallet: () => void;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  sendTx: (
    build: Transaction | (() => Promise<Transaction>),
    connection?: Connection
  ) => Promise<string>;
  signMessage: (msg: Uint8Array) => Promise<Uint8Array>;
};

const Ctx = createContext<WalletCtx | null>(null);
const SAVED_WALLET_KEY = "trumpd.walletName";

function walletRegistry() {
  try {
    return DEPRECATED_getWallets();
  } catch {
    return getWallets();
  }
}

function isSolanaStandardWallet(w: Wallet): boolean {
  const hasConnect = "standard:connect" in w.features;
  const hasSign = "solana:signTransaction" in w.features || "solana:signAndSendTransaction" in w.features;
  const supportsSolana = !w.chains?.length || w.chains.some((c) => c.startsWith("solana:"));
  return hasConnect && hasSign && supportsSolana;
}

function discoverSolanaWallets(): Wallet[] {
  if (typeof window === "undefined") return [];
  try {
    const seen = new Set<string>();
    const out: Wallet[] = [];
    for (const w of walletRegistry().get()) {
      if (!isSolanaStandardWallet(w) || seen.has(w.name)) continue;
      seen.add(w.name);
      out.push(w);
    }
    return out;
  } catch {
    return [];
  }
}

function discoverLegacyProviders(standardWallets: Wallet[]): LegacyWalletOption[] {
  if (typeof window === "undefined") return [];
  const w = window as any;
  const stdNames = new Set(standardWallets.map((x) => x.name.toLowerCase()));
  const candidates: { name: string; provider: any }[] = [
    { name: "Phantom", provider: w.phantom?.solana },
    { name: "Solflare", provider: w.solflare },
    { name: "Backpack", provider: w.backpack?.solana },
    { name: "Coinbase Wallet", provider: w.coinbaseSolana },
    { name: "Solana Wallet", provider: w.solana },
  ];
  const seenProviders = new Set<any>();
  const out: LegacyWalletOption[] = [];
  for (const c of candidates) {
    if (!c.provider || seenProviders.has(c.provider)) continue;
    seenProviders.add(c.provider);
    if (stdNames.has(c.name.toLowerCase())) continue;
    if (c.name === "Solana Wallet" && standardWallets.length > 0 && c.provider === w.solana) {
      if (w.solana?.isPhantom && stdNames.has("phantom")) continue;
      if (w.solana?.isSolflare && stdNames.has("solflare")) continue;
      if (w.solana?.isBackpack && stdNames.has("backpack")) continue;
    }
    if (typeof c.provider.connect === "function") {
      out.push({ name: c.name, provider: c.provider });
    }
  }
  return out;
}

function accountToBase58(account: WalletAccount): string {
  if (account.publicKey?.length === 32) {
    return new PublicKey(account.publicKey).toBase58();
  }
  if (account.address) {
    return new PublicKey(account.address).toBase58();
  }
  throw new Error("Wallet returned an invalid Solana account.");
}

function pickSolanaAccount(wallet: Wallet, accounts?: readonly WalletAccount[]): WalletAccount | undefined {
  const list = accounts?.length ? accounts : wallet.accounts;
  if (!list?.length) return undefined;
  return list.find((a) => !a.chains?.length || a.chains.some((c) => c.startsWith("solana:"))) ?? list[0];
}

export function explainWalletError(e: unknown): string {
  const errObj = e as { message?: string; logs?: string[]; transactionLogs?: string[] } | null;
  const logs = errObj?.logs ?? errObj?.transactionLogs;
  if (Array.isArray(logs)) {
    const anchorLine = logs.find((l) => l.includes("Error Message:"));
    if (anchorLine) {
      return anchorLine.split("Error Message:")[1]?.trim() || anchorLine;
    }
  }
  const raw = e instanceof Error ? e.message : String(e);
  if (/user rejected|rejected the request|cancelled|canceled|4001/i.test(raw)) {
    return "Wallet approval was cancelled. Approve the request in your wallet extension.";
  }
  if (/unsupported chain|network|devnet/i.test(raw)) {
    return "Switch your wallet extension to Solana Devnet and try again.";
  }
  if (/locked|unauthorized|not authorized/i.test(raw)) {
    return "Your wallet is locked. Unlock the extension and try again.";
  }
  return raw;
}

async function confirmViaPollOrSocket(
  connection: Connection,
  signature: string,
  blockhash: string,
  lastValidBlockHeight: number
) {
  const started = Date.now();
  const socketPromise = connection
    .confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed")
    .then((r) => r.value.err);

  const pollPromise = (async () => {
    while (Date.now() - started < 45_000) {
      try {
        const st = (await connection.getSignatureStatuses([signature])).value[0];
        if (st?.err) return st.err;
        if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") return null;
      } catch {}
      await new Promise((r) => setTimeout(r, 1200));
    }
    throw new Error("Transaction confirmation timed out.");
  })();

  return Promise.race([socketPromise, pollPromise]);
}

/**
 * Pure Wallet Standard adapter (adopted from UltraPong & Herd):
 * Signs via `solana:signTransaction` and broadcasts directly with `connection.sendRawTransaction`
 * so MagicBlock TEE transactions never route through a wallet's L1 RPC.
 */
export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [availableWallets, setAvailableWallets] = useState<Wallet[]>([]);
  const [legacyProviders, setLegacyProviders] = useState<LegacyWalletOption[]>([]);
  const [activeWallet, setActiveWallet] = useState<Wallet | null>(null);
  const [activeAccount, setActiveAccount] = useState<WalletAccount | null>(null);
  const [activeLegacy, setActiveLegacy] = useState<LegacyWalletOption | null>(null);
  const [legacyAddr, setLegacyAddr] = useState<string | undefined>();
  const [activeLocal, setActiveLocal] = useState<DevnetWallet | null>(null);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [connectingWallet, setConnectingWallet] = useState<string | null>(null);
  const [walletError, setWalletError] = useState("");
  const [ready, setReady] = useState(false);

  const refreshWallets = useCallback(() => {
    const std = discoverSolanaWallets();
    setAvailableWallets(std);
    setLegacyProviders(discoverLegacyProviders(std));
  }, []);

  const connectWallet = useCallback(async (wallet: Wallet, silent = false) => {
    if (!silent) {
      setConnectingWallet(wallet.name);
      setWalletError("");
    }
    try {
      const f = wallet.features["standard:connect"] as ConnectFeature;
      const res = silent ? await f.connect({ silent: true }) : await f.connect();
      const account = pickSolanaAccount(wallet, res?.accounts);
      if (!account) {
        throw new Error("No Solana account returned. Unlock your wallet and select an account.");
      }
      accountToBase58(account);
      setActiveWallet(wallet);
      setActiveAccount(account);
      setActiveLegacy(null);
      setLegacyAddr(undefined);
      setActiveLocal(null);
      setWalletModalOpen(false);
      try {
        sessionStorage.setItem(SAVED_WALLET_KEY, wallet.name);
      } catch {}
    } catch (e) {
      if (!silent) setWalletError(explainWalletError(e));
      throw e;
    } finally {
      if (!silent) setConnectingWallet(null);
    }
  }, []);

  const connectLegacy = useCallback(async (option: LegacyWalletOption) => {
    setConnectingWallet(option.name);
    setWalletError("");
    try {
      const resp = await option.provider.connect();
      if (!resp?.publicKey && !option.provider.publicKey) {
        await new Promise((r) => setTimeout(r, 120));
      }
      const pk = resp?.publicKey ?? option.provider.publicKey;
      if (!pk) {
        throw new Error("Unlock your wallet extension and approve the connection request.");
      }
      const addr = typeof pk.toBase58 === "function" ? pk.toBase58() : new PublicKey(pk).toBase58();
      setActiveWallet(null);
      setActiveAccount(null);
      setActiveLegacy(option);
      setLegacyAddr(addr);
      setActiveLocal(null);
      setWalletModalOpen(false);
      try {
        sessionStorage.setItem(SAVED_WALLET_KEY, `legacy:${option.name}`);
      } catch {}
    } catch (e) {
      setWalletError(explainWalletError(e));
      throw e;
    } finally {
      setConnectingWallet(null);
    }
  }, []);

  const connectLocalWallet = useCallback(() => {
    const local = loadStoredWallet() ?? createDevnetWallet();
    storeWallet(local.keypair);
    setActiveWallet(null);
    setActiveAccount(null);
    setActiveLegacy(null);
    setLegacyAddr(undefined);
    setActiveLocal(local);
    setWalletError("");
    setWalletModalOpen(false);
    try {
      sessionStorage.setItem(SAVED_WALLET_KEY, "local");
    } catch {}
  }, []);

  const exportLocalWallet = useCallback(() => {
    if (!activeLocal) return;
    const blob = new Blob([walletFile(activeLocal.keypair)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `trumpd-devnet-${shortAddress(activeLocal.address)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [activeLocal]);

  useEffect(() => {
    refreshWallets();
    let unsubRegister = () => {};
    let unsubUnreg = () => {};
    try {
      const api = walletRegistry();
      unsubRegister = api.on("register", refreshWallets);
      unsubUnreg = api.on("unregister", refreshWallets);
    } catch {}

    const onWindowReady = () => refreshWallets();
    window.addEventListener("load", onWindowReady);
    window.addEventListener("focus", onWindowReady);

    const std = discoverSolanaWallets();
    const leg = discoverLegacyProviders(std);
    const savedName = (() => {
      try {
        return sessionStorage.getItem(SAVED_WALLET_KEY);
      } catch {
        return null;
      }
    })();

    if (savedName === "local") {
      const local = loadStoredWallet();
      if (local) setActiveLocal(local);
      setReady(true);
    } else if (savedName?.startsWith("legacy:")) {
      const targetName = savedName.slice(7);
      const found = leg.find((l) => l.name === targetName);
      if (found?.provider.publicKey) {
        const pk = found.provider.publicKey;
        setActiveLegacy(found);
        setLegacyAddr(typeof pk.toBase58 === "function" ? pk.toBase58() : String(pk));
      }
      setReady(true);
    } else if (savedName) {
      const match = std.find((w) => w.name === savedName);
      if (match) {
        connectWallet(match, true).catch(() => undefined).finally(() => setReady(true));
      } else {
        setReady(true);
      }
    } else {
      const local = loadStoredWallet();
      const connectedStd = std.find((w) => w.accounts?.length > 0);
      if (connectedStd) {
        const acc = pickSolanaAccount(connectedStd);
        if (acc) {
          setActiveWallet(connectedStd);
          setActiveAccount(acc);
        }
      } else {
        const connectedLeg = leg.find((l) => l.provider.isConnected && l.provider.publicKey);
        if (connectedLeg) {
          const pk = connectedLeg.provider.publicKey;
          setActiveLegacy(connectedLeg);
          setLegacyAddr(typeof pk.toBase58 === "function" ? pk.toBase58() : String(pk));
        } else if (local) {
          setActiveLocal(local);
          try {
            sessionStorage.setItem(SAVED_WALLET_KEY, "local");
          } catch {}
        }
      }
      setReady(true);
    }

    return () => {
      unsubRegister();
      unsubUnreg();
      window.removeEventListener("load", onWindowReady);
      window.removeEventListener("focus", onWindowReady);
    };
  }, [connectWallet, refreshWallets]);

  useEffect(() => {
    if (!activeWallet || !("standard:events" in activeWallet.features)) return;
    try {
      const ef = activeWallet.features["standard:events"] as EventsFeature;
      return ef.on("change", ({ accounts }) => {
        if (!accounts) return;
        const next = pickSolanaAccount(activeWallet, accounts);
        if (!next) {
          setActiveWallet(null);
          setActiveAccount(null);
        } else {
          setActiveAccount(next);
        }
      });
    } catch {
      return;
    }
  }, [activeWallet]);

  useEffect(() => {
    const provider = activeLegacy?.provider;
    if (!provider || typeof provider.on !== "function") return;
    const onAccountChanged = (pk: any) => {
      if (!pk) {
        setActiveLegacy(null);
        setLegacyAddr(undefined);
      } else {
        setLegacyAddr(typeof pk.toBase58 === "function" ? pk.toBase58() : new PublicKey(pk).toBase58());
      }
    };
    const onDisconnect = () => {
      setActiveLegacy(null);
      setLegacyAddr(undefined);
    };
    provider.on("accountChanged", onAccountChanged);
    provider.on("disconnect", onDisconnect);
    return () => {
      provider.removeListener?.("accountChanged", onAccountChanged);
      provider.removeListener?.("disconnect", onDisconnect);
    };
  }, [activeLegacy]);

  const address = useMemo(() => {
    if (activeLocal) return activeLocal.address;
    if (activeAccount) {
      try {
        return accountToBase58(activeAccount);
      } catch {
        return undefined;
      }
    }
    return legacyAddr;
  }, [activeAccount, activeLocal, legacyAddr]);

  const openWalletModal = useCallback(() => {
    setWalletError("");
    refreshWallets();
    setWalletModalOpen(true);
  }, [refreshWallets]);

  const closeWalletModal = useCallback(() => {
    setWalletModalOpen(false);
    setWalletError("");
  }, []);

  const clearWalletError = useCallback(() => setWalletError(""), []);

  const login = useCallback(async () => {
    openWalletModal();
  }, [openWalletModal]);

  const logout = useCallback(async () => {
    if (activeWallet && "standard:disconnect" in activeWallet.features) {
      await (activeWallet.features["standard:disconnect"] as DisconnectFeature).disconnect().catch(() => undefined);
    }
    if (activeLegacy?.provider?.disconnect) {
      try {
        await activeLegacy.provider.disconnect();
      } catch {}
    }
    setActiveWallet(null);
    setActiveAccount(null);
    setActiveLegacy(null);
    setLegacyAddr(undefined);
    setActiveLocal(null);
    if (activeLocal) forgetStoredWallet();
    setWalletError("");
    try {
      sessionStorage.removeItem(SAVED_WALLET_KEY);
    } catch {}
  }, [activeWallet, activeLegacy, activeLocal]);

  const sendTx = useCallback(
    async (build: Transaction | (() => Promise<Transaction>), connection = baseConnection()) => {
      if (!address) {
        openWalletModal();
        throw new Error("Connect a Solana wallet first.");
      }
      const tx = typeof build === "function" ? await build() : build;
      const signer = new PublicKey(address);
      const isTee = connection.rpcEndpoint.includes("devnet-tee") || connection.rpcEndpoint.includes("devnet-as");

      const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
      tx.feePayer = signer;
      tx.recentBlockhash = blockhash;

      let signature: string;
      try {
        if (activeLocal) {
          tx.partialSign(activeLocal.keypair);
          signature = await connection.sendRawTransaction(tx.serialize(), {
            skipPreflight: isTee,
            maxRetries: 3,
          });
        } else if (activeWallet && activeAccount) {
          if ("solana:signTransaction" in activeWallet.features) {
            const sf = activeWallet.features["solana:signTransaction"] as SignTxFeature;
            const [out] = await sf.signTransaction({
              account: activeAccount,
              chain: "solana:devnet",
              transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }),
            });
            signature = await connection.sendRawTransaction(out.signedTransaction, {
              skipPreflight: isTee,
              maxRetries: 3,
            });
          } else if ("solana:signAndSendTransaction" in activeWallet.features && !isTee) {
            const ssf = activeWallet.features["solana:signAndSendTransaction"] as SignAndSendTxFeature;
            const [out] = await ssf.signAndSendTransaction({
              account: activeAccount,
              chain: "solana:devnet",
              transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }),
            });
            const bs58Mod = (await import("bs58")).default;
            signature = bs58Mod.encode(out.signature);
          } else {
            throw new Error("Wallet does not support solana:signTransaction for MagicBlock TEE.");
          }
        } else if (activeLegacy?.provider?.signTransaction) {
          const signed = await activeLegacy.provider.signTransaction(tx);
          signature = await connection.sendRawTransaction(signed.serialize(), {
            skipPreflight: isTee,
            maxRetries: 3,
          });
        } else {
          throw new Error("Connected wallet does not support signTransaction.");
        }
      } catch (e) {
        throw new Error(explainWalletError(e));
      }

      const err = await confirmViaPollOrSocket(connection, signature, blockhash, lastValidBlockHeight);
      if (err) throw new Error(`Transaction failed: ${JSON.stringify(err)}`);
      return signature;
    },
    [address, activeWallet, activeAccount, activeLegacy, activeLocal, openWalletModal]
  );

  const signMessage = useCallback(
    async (msg: Uint8Array) => {
      if (activeLocal) {
        return nacl.sign.detached(msg, activeLocal.keypair.secretKey);
      }
      if (activeWallet && activeAccount && "solana:signMessage" in activeWallet.features) {
        const mf = activeWallet.features["solana:signMessage"] as SignMsgFeature;
        const [out] = await mf.signMessage({ account: activeAccount, message: msg });
        return out.signature;
      }
      if (activeLegacy?.provider?.signMessage) {
        const res = await activeLegacy.provider.signMessage(msg, "utf8");
        return res.signature ?? res;
      }
      throw new Error("Connected wallet does not support signMessage.");
    },
    [activeWallet, activeAccount, activeLegacy, activeLocal]
  );

  const value = useMemo<WalletCtx>(
    () => ({
      ready,
      authenticated: Boolean(address),
      isConnected: Boolean(address),
      address,
      pubkey: address ? new PublicKey(address) : undefined,
      walletName: activeLocal ? "Devnet Pass" : activeWallet?.name ?? activeLegacy?.name,
      availableWallets,
      legacyProviders,
      isLocalWallet: Boolean(activeLocal),
      walletModalOpen,
      connectingWallet,
      walletError,
      openWalletModal,
      closeWalletModal,
      clearWalletError,
      refreshWallets,
      connectWallet: (w: Wallet) => connectWallet(w, false),
      connectLegacy,
      connectLocalWallet,
      exportLocalWallet,
      login,
      logout,
      sendTx,
      signMessage,
    }),
    [
      ready,
      address,
      activeWallet,
      activeLegacy,
      activeLocal,
      availableWallets,
      legacyProviders,
      walletModalOpen,
      connectingWallet,
      walletError,
      openWalletModal,
      closeWalletModal,
      clearWalletError,
      refreshWallets,
      connectWallet,
      connectLegacy,
      connectLocalWallet,
      exportLocalWallet,
      login,
      logout,
      sendTx,
      signMessage,
    ]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSolanaWallet(): WalletCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSolanaWallet must be used inside <Providers>");
  return ctx;
}

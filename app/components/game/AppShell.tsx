"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  ChevronDown,
  Coins,
  Download,
  ExternalLink,
  KeyRound,
  Layers,
  LogOut,
  Package,
  RefreshCw,
  ShieldCheck,
  Swords,
  Trophy,
  Vault,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { DevnetBootstrap } from "@/components/DevnetBootstrap";
import { LandingGate } from "@/components/LandingGate";
import { NetworkGuard } from "@/components/NetworkGuard";
import { explorerAddr } from "@/lib/chain";
import { fmtUsd } from "@/lib/contracts";
import { useBalances } from "@/lib/useBalances";
import { useSolanaWallet } from "@/lib/wallet";

const links = [
  { href: "/", name: "Arena", icon: Swords },
  { href: "/decks", name: "Vault", icon: Vault },
  { href: "/packs", name: "Packs", icon: Package },
  { href: "/collection", name: "Collection", icon: Layers },
  { href: "/leaderboard", name: "Ranks", icon: Trophy },
];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const game =
    path === "/" ||
    path === "/collection" ||
    path === "/packs" ||
    path === "/play" ||
    path === "/leaderboard";
  const {
    address,
    isConnected,
    ready,
    authenticated,
    walletName,
    isLocalWallet,
    availableWallets,
    legacyProviders,
    walletModalOpen,
    connectingWallet,
    walletError,
    openWalletModal,
    closeWalletModal,
    refreshWallets,
    connectWallet,
    connectLegacy,
    connectLocalWallet,
    exportLocalWallet,
    logout,
  } = useSolanaWallet();
  const { balances, refetch: refetchBalances } = useBalances();
  const [funding, setFunding] = useState(false);
  const [fundNote, setFundNote] = useState("");

  useEffect(() => {
    if (!walletModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !connectingWallet) closeWalletModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [walletModalOpen, connectingWallet, closeWalletModal]);

  if (path.startsWith("/stats")) return <>{children}</>;
  if (!authenticated) return <LandingGate />;

  const totalOptions = availableWallets.length + legacyProviders.length;

  async function fundGas() {
    if (!address) return;
    setFunding(true);
    setFundNote("");
    try {
      const response = await fetch("/api/starter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 429 || result.reason === "cooldown") {
        throw new Error("This wallet used its daily airdrop.");
      }
      if (!response.ok || result.error) throw new Error(result.error || "Airdrop failed.");
      setFundNote("1 Devnet SOL sent.");
      await refetchBalances();
    } catch (error) {
      setFundNote(error instanceof Error ? error.message : "Airdrop failed.");
    } finally {
      setFunding(false);
    }
  }

  return (
    <>
      <a href="#main-content" className="sr-only">
        Skip to main content
      </a>
      <header className="site-header">
        <Link className="brand-lockup" href="/" aria-label="Trumpd home">
          <span className="brand-icon">
            <Zap size={18} fill="currentColor" aria-hidden="true" />
          </span>
          <b>
            Trumpd<sup>Devnet</sup>
          </b>
        </Link>
        <nav className="desktop-nav" aria-label="Main navigation">
          {links.map(({ href, name, icon: Icon }) => (
            <Link className={path === href ? "active" : ""} href={href} key={href}>
              <Icon size={15} aria-hidden="true" />
              {name}
            </Link>
          ))}
        </nav>
        <div className="header-right">
          <span className="network-label">
            <span aria-hidden="true" />
            Solana Devnet
          </span>
          <Link
            className="sol-chip"
            href="/decks"
            aria-label={`${balances.sol.toFixed(3)} Devnet SOL in your wallet`}
          >
            <Coins size={13} aria-hidden="true" />
            <b>{balances.sol.toFixed(2)}</b>
            <span>SOL</span>
          </Link>
          <button
            type="button"
            className="wallet-button"
            onClick={openWalletModal}
            aria-label={address ? `Wallet ${address.slice(0, 4)}…${address.slice(-4)}` : "Connect wallet"}
          >
            <span className="wallet-avatar">
              {isLocalWallet ? (
                <KeyRound size={12} aria-hidden="true" />
              ) : (
                <Wallet size={12} aria-hidden="true" />
              )}
            </span>
            <span>{address ? `${address.slice(0, 4)}…${address.slice(-4)}` : "Connect"}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
        </div>
      </header>

      <DevnetBootstrap />

      <main id="main-content" className={game ? "game-main" : "legacy-main"}>
        {game ? (
          children
        ) : (
          <>
            <nav className="vault-subnav" aria-label="Vault sections">
              {[
                ["/deposit", "Fund & mint"],
                ["/decks", "My decks"],
                ["/arena", "Onchain arena"],
                ["/pool", "Liquidity"],
                ["/withdraw", "Exit"],
              ].map(([href, label]) => (
                <Link key={href} href={href} className={path === href ? "active" : ""}>
                  {label}
                </Link>
              ))}
            </nav>
            <NetworkGuard>{children}</NetworkGuard>
          </>
        )}
      </main>

      <footer className="site-footer">
        <span>
          <span className="footer-mark" aria-hidden="true">
            <Zap size={11} fill="currentColor" />
          </span>
          Trumpd Arena
        </span>
        <span>
          Solana Devnet
          <span className="footer-dot" aria-hidden="true" />
          MagicBlock private rollups
        </span>
      </footer>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {links.map(({ href, name, icon: Icon }) => (
          <Link className={path === href ? "active" : ""} href={href} key={href}>
            <Icon size={19} aria-hidden="true" />
            <span>{name}</span>
          </Link>
        ))}
      </nav>

      {walletModalOpen && (
        <div className="modal-backdrop">
          <button
            type="button"
            className="sr-only"
            aria-label="Close wallet dialog"
            onClick={() => {
              if (!connectingWallet) closeWalletModal();
            }}
          />
          <section className="wallet-dialog" role="dialog" aria-modal="true" aria-label="Wallet">
            <button
              type="button"
              className="dismiss"
              onClick={closeWalletModal}
              aria-label="Close wallet dialog"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <span className="brand-icon">
              <Wallet size={20} aria-hidden="true" />
            </span>
            <h2>{isConnected ? "Your Devnet pass" : "Connect a Devnet wallet"}</h2>
            <p>
              {isConnected
                ? `${walletName || "Solana wallet"} · ${isLocalWallet ? "browser-only key stored on this device" : "external wallet"}`
                : "Create a browser pass or connect an existing Solana wallet."}
            </p>
            {walletError && (
              <p className="err" aria-live="polite">
                {walletError}
              </p>
            )}
            {isConnected ? (
              <>
                <code>{address}</code>
                <div className="wallet-balance-grid">
                  <div>
                    <span>Gas</span>
                    <b>{balances.sol.toFixed(3)} SOL</b>
                  </div>
                  <div>
                    <span>Test USD</span>
                    <b>{fmtUsd(balances.tusd)} tUSD</b>
                  </div>
                </div>
                <div className="wallet-dialog-links">
                  <a href={explorerAddr(address!, "l1")} target="_blank" rel="noreferrer">
                    Explorer <ExternalLink size={12} aria-hidden="true" />
                  </a>
                  {isLocalWallet && (
                    <button type="button" onClick={exportLocalWallet}>
                      <Download size={12} aria-hidden="true" /> Recovery file
                    </button>
                  )}
                </div>
                {isLocalWallet && (
                  <div className="wallet-airdrop">
                    <div>
                      <ShieldCheck size={16} aria-hidden="true" />
                      <span>
                        <b>Devnet gas station</b>
                        <small>1 SOL once every 24 hours</small>
                      </span>
                    </div>
                    <button type="button" disabled={funding} onClick={() => void fundGas()}>
                      {funding ? "Sending…" : "Airdrop SOL"}
                    </button>
                    {fundNote && <p aria-live="polite">{fundNote}</p>}
                  </div>
                )}
                <button
                  type="button"
                  className="subtle-button"
                  onClick={() => {
                    void logout();
                    closeWalletModal();
                  }}
                >
                  <LogOut size={14} aria-hidden="true" /> Sign out
                </button>
              </>
            ) : (
              <div>
                <button
                  type="button"
                  className="wallet-choice local"
                  onClick={() => {
                    connectLocalWallet();
                    closeWalletModal();
                  }}
                >
                  <span className="wallet-choice-icon">
                    <KeyRound size={17} aria-hidden="true" />
                  </span>
                  <span>
                    <b>Create Devnet pass</b>
                    <small>No extension needed · browser only</small>
                  </span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </button>
                {availableWallets.map((wallet) => (
                  <button
                    type="button"
                    key={wallet.name}
                    className="wallet-choice"
                    disabled={Boolean(connectingWallet)}
                    onClick={() => void connectWallet(wallet).catch(() => undefined)}
                  >
                    {wallet.icon ? (
                      <img src={wallet.icon} alt="" width={20} height={20} />
                    ) : (
                      <Wallet size={16} aria-hidden="true" />
                    )}
                    <span>{connectingWallet === wallet.name ? `Connecting ${wallet.name}…` : wallet.name}</span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                ))}
                {legacyProviders.map((provider) => (
                  <button
                    type="button"
                    key={provider.name}
                    className="wallet-choice"
                    disabled={Boolean(connectingWallet)}
                    onClick={() => void connectLegacy(provider).catch(() => undefined)}
                  >
                    <Wallet size={16} aria-hidden="true" />
                    <span>{connectingWallet === provider.name ? `Connecting ${provider.name}…` : provider.name}</span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                ))}
                {totalOptions === 0 && ready && (
                  <p className="wallet-none">No wallet extension detected. The Devnet pass works without one.</p>
                )}
                <button type="button" className="subtle-button" onClick={refreshWallets}>
                  <RefreshCw size={13} aria-hidden="true" /> Rescan wallets
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}

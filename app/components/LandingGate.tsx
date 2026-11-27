"use client";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Github, KeyRound, RefreshCw, ShieldCheck, Sparkles, Wallet, Zap } from "lucide-react";
import { cardById, decks } from "@/lib/game/catalog";
import { useSolanaWallet } from "@/lib/wallet";

export function LandingGate() {
  const {
    ready,
    availableWallets,
    legacyProviders,
    connectWallet,
    connectLegacy,
    connectLocalWallet,
    connectingWallet,
    walletError,
    refreshWallets,
  } = useSolanaWallet();
  const heroCards = [decks[2].cards[0], decks[1].cards[0], decks[0].cards[0]];

  return (
    <div className="gate-shell">
      <header className="gate-nav">
        <Link href="/" className="gate-brand" aria-label="Trumpd home">
          <span className="gate-brand-mark"><Zap size={17} fill="currentColor" /></span>
          <span>TRUMPD</span><sup>DEVNET</sup>
        </Link>
        <nav aria-label="Project links">
          <a href="https://docs.magicblock.gg" target="_blank" rel="noreferrer">MagicBlock docs <ArrowUpRight size={12} /></a>
          <a href="https://github.com/farhan0-code/trumpd" target="_blank" rel="noreferrer"><Github size={14} /> Source</a>
        </nav>
        <span className="gate-live"><i /> Solana Devnet</span>
      </header>

      <main className="gate-main">
        <section className="gate-hero">
          <div className="gate-kicker"><span>V10 / ENTERTAINMENT FINANCE</span><span>SEASON 01</span></div>
          <h1>Your cards<br />should earn<br /><em>their keep.</em></h1>
          <p className="gate-lede">
            A yield-backed card arena on Solana. Stake a deck, earn while it sits,
            then settle the score in a private MagicBlock rollup.
          </p>
          <div className="gate-actions">
            <button className="gate-primary" onClick={connectLocalWallet} disabled={!ready}>
              <KeyRound size={17} />
              <span>Create a Devnet pass</span>
              <ArrowRight size={17} />
            </button>
            <button className="gate-secondary" onClick={() => document.getElementById("wallet-options")?.scrollIntoView({ behavior: "smooth", block: "center" })}>
              <Wallet size={16} /> Use an existing wallet
            </button>
          </div>
          <p className="gate-reassure"><ShieldCheck size={14} /> One click creates a browser wallet. We airdrop 1 Devnet SOL. No real funds.</p>

          <ol className="gate-steps">
            <li><span>01</span><div><b>Claim a free pack</b><p>Your first deck is minted as a soulbound Token-2022 NFT.</p></div></li>
            <li><span>02</span><div><b>Fund the fight</b><p>Test tokens and yield come from the protocol faucet.</p></div></li>
            <li><span>03</span><div><b>Battle in private</b><p>VRF picks the order. A TEE rollup runs the fight and settles to L1.</p></div></li>
          </ol>
        </section>

        <aside className="gate-pass" aria-label="Player pass and wallet options">
          <div className="gate-pass-top"><span>PLAYER PASS</span><span>NO. 001</span></div>
          <div className="gate-fan" aria-hidden>
            {heroCards.map((id, index) => (
              <img key={id} src={cardById(id).src} alt="" style={{ "--fan": index } as React.CSSProperties} draggable={false} />
            ))}
            <span className="gate-fan-stamp">ONCHAIN<br />DECK</span>
          </div>
          <div className="gate-pass-copy">
            <span className="gate-pass-label"><Sparkles size={13} /> STARTER ACCESS</span>
            <h2>One free pack.<br />Three ways to play.</h2>
            <p>Practice offline, fight the house bot onchain, or enter the ranked arena.</p>
          </div>
          <div className="gate-protocol">
            <div><b>1 SOL</b><span>STARTING GAS</span></div>
            <div><b>10 tUSD</b><span>PACK COLLATERAL</span></div>
            <div><b>0.1%</b><span>MAX STAKE</span></div>
          </div>

          <div className="gate-wallet-options" id="wallet-options">
            <span className="gate-options-label">BROWSER WALLETS</span>
            {!ready ? (
              <span className="gate-loading">Scanning for wallets…</span>
            ) : availableWallets.length + legacyProviders.length === 0 ? (
              <>
                <p className="gate-empty">No extension detected. The Devnet pass above works right here.</p>
                <button className="gate-refresh" onClick={refreshWallets}><RefreshCw size={13} /> Rescan wallets</button>
              </>
            ) : (
              [...availableWallets.map((wallet) => ({ name: wallet.name, icon: wallet.icon, connect: () => connectWallet(wallet) })),
                ...legacyProviders.map((provider) => ({ name: provider.name, icon: undefined, connect: () => connectLegacy(provider) }))].map((option) => (
                <button key={option.name} className="gate-wallet" disabled={Boolean(connectingWallet)} onClick={() => void option.connect().catch(() => undefined)}>
                  {option.icon ? <img src={option.icon} alt="" width={18} height={18} /> : <Wallet size={16} />}
                  <span>{connectingWallet === option.name ? `Connecting ${option.name}…` : option.name}</span>
                  <ArrowUpRight size={13} />
                </button>
              ))
            )}
            {walletError && <p className="gate-error">{walletError}</p>}
          </div>
        </aside>
      </main>

      <footer className="gate-ticker">
        <span><i /> LIVE ON DEVNET</span>
        <span>MAGICBLOCK PER</span><span>EPHEMERAL VRF</span><span>TOKEN-2022 DECKS</span><span>ANCHOR 1.0</span>
        <span className="gate-ticker-end">BUILT FOR BLITZ V10</span>
      </footer>
    </div>
  );
}

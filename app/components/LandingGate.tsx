"use client";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Github, KeyRound, RefreshCw, ShieldCheck, Wallet, Zap } from "lucide-react";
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
          <span className="gate-brand-mark">
            <Zap size={16} fill="currentColor" aria-hidden="true" />
          </span>
          <span>Trumpd</span>
          <sup>Devnet</sup>
        </Link>
        <nav aria-label="Project links">
          <a href="https://docs.magicblock.gg" target="_blank" rel="noreferrer">
            MagicBlock docs <ArrowUpRight size={12} aria-hidden="true" />
          </a>
          <a href="https://github.com/farhan0-code/trumpd" target="_blank" rel="noreferrer">
            <Github size={14} aria-hidden="true" /> Source
          </a>
        </nav>
        <span className="gate-live">
          <i aria-hidden="true" /> Solana Devnet
        </span>
      </header>

      <main className="gate-main">
        <section className="gate-hero">
          <div className="gate-kicker">Solana Devnet · Season 01</div>
          <h1>
            Your cards
            <br />
            should earn
            <br />
            <em>their keep</em>
          </h1>
          <p className="gate-lede">
            A yield-backed card arena on Solana. Mint a deck, accrue vault yield while you hold it, and settle matches privately in a MagicBlock rollup.
          </p>
          <div className="gate-actions">
            <button type="button" className="gate-primary" onClick={connectLocalWallet} disabled={!ready}>
              <KeyRound size={17} aria-hidden="true" />
              <span>Create Devnet pass</span>
              <ArrowRight size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="gate-secondary"
              onClick={() => document.getElementById("wallet-options")?.scrollIntoView({ behavior: "smooth", block: "center" })}
            >
              <Wallet size={16} aria-hidden="true" /> Use existing wallet
            </button>
          </div>
          <p className="gate-reassure">
            <ShieldCheck size={15} aria-hidden="true" /> One click creates a local Devnet keypair and airdrops 1 test SOL. No real funds are involved.
          </p>

          <ol className="gate-steps">
            <li>
              <span>01</span>
              <div>
                <b>Claim a free pack</b>
                <p>Mint your first starter deck as a soulbound Token-2022 NFT.</p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <b>Fund the fight</b>
                <p>Claim testnet tUSD and tGOLD from the Devnet faucet to back stakes and earn yield.</p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <b>Battle in private</b>
                <p>Ephemeral VRF seals the RNG order inside a MagicBlock TEE rollup and settles to Solana L1.</p>
              </div>
            </li>
          </ol>
        </section>

        <aside className="gate-pass" aria-label="Player pass and wallet options">
          <div className="gate-pass-top">
            <span>Player pass</span>
            <span>No. 001</span>
          </div>
          <div className="gate-fan" aria-hidden="true">
            {heroCards.map((id) => (
              <img key={id} src={cardById(id).src} alt="" width={132} height={182} draggable={false} />
            ))}
          </div>
          <div className="gate-pass-copy">
            <h2>One free pack. Three ways to play.</h2>
            <p>Practice offline, challenge the house bot onchain, or enter ranked PvP.</p>
          </div>
          <div className="gate-protocol">
            <div>
              <b>1 SOL</b>
              <span>Starting gas</span>
            </div>
            <div>
              <b>10 tUSD</b>
              <span>Pack collateral</span>
            </div>
            <div>
              <b>500</b>
              <span>Starting Elo</span>
            </div>
          </div>

          <div className="gate-wallet-options" id="wallet-options">
            <span className="gate-options-label">Browser wallets</span>
            {!ready ? (
              <span className="gate-loading">Scanning for wallets…</span>
            ) : availableWallets.length + legacyProviders.length === 0 ? (
              <>
                <p className="gate-empty">No wallet extension detected. Create a Devnet pass to start immediately.</p>
                <button type="button" className="gate-refresh" onClick={refreshWallets}>
                  <RefreshCw size={13} aria-hidden="true" /> Rescan wallets
                </button>
              </>
            ) : (
              [
                ...availableWallets.map((wallet) => ({
                  name: wallet.name,
                  icon: wallet.icon,
                  connect: () => connectWallet(wallet),
                })),
                ...legacyProviders.map((provider) => ({
                  name: provider.name,
                  icon: undefined,
                  connect: () => connectLegacy(provider),
                })),
              ].map((option) => (
                <button
                  type="button"
                  key={option.name}
                  className="gate-wallet"
                  disabled={Boolean(connectingWallet)}
                  onClick={() => void option.connect().catch(() => undefined)}
                >
                  {option.icon ? (
                    <img src={option.icon} alt="" width={18} height={18} />
                  ) : (
                    <Wallet size={16} aria-hidden="true" />
                  )}
                  <span>{connectingWallet === option.name ? `Connecting ${option.name}…` : option.name}</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </button>
              ))
            )}
            {walletError && (
              <p className="gate-error" aria-live="polite">
                {walletError}
              </p>
            )}
          </div>
        </aside>
      </main>

      <footer className="gate-ticker">
        <span>Solana Devnet</span>
        <span>MagicBlock PER</span>
        <span>Ephemeral VRF</span>
        <span>Token-2022 decks</span>
        <span className="gate-ticker-end">Anchor 1.0</span>
      </footer>
    </div>
  );
}

"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Coins,
  Flame,
  KeyRound,
  Layers,
  LockKeyhole,
  Package,
  ShieldCheck,
  Swords,
  Vault,
  Volume2,
  VolumeX,
  Wallet,
  Zap,
} from "lucide-react";
import { fmtUsd } from "@/lib/contracts";
import { cardById, decks } from "@/lib/game/catalog";
import { useBalances } from "@/lib/useBalances";
import { useDecks } from "@/lib/useDecks";
import { useSolanaWallet } from "@/lib/wallet";
import { BRAND } from "@/lib/brand";
import HoloCard from "./HoloCard";

/** Title screen: shown once per browser session, then the command center takes over until the tab is closed. */
export function StartScreen({ onStart }: { onStart: () => void }) {
  return (
    <button type="button" className="start-screen start-banner-screen" onClick={onStart} aria-label="Tap to start">
      <img className="start-banner" src="/trumpd-banner.jpg" alt="Trumpd: collect, build, battle" draggable={false} />
      <span className="start-tap">Tap to enter arena</span>
    </button>
  );
}

/** Season command center: choose a deck, see account runway, and move into a mode. */
export function MainMenu({
  tier,
  onTier,
  onBattle,
  audio,
  onAudio,
}: {
  tier: number;
  onTier: (t: number) => void;
  onBattle: () => void;
  audio: boolean;
  onAudio: () => void;
}) {
  const deck = decks[tier];
  const step = (delta: number) => onTier((tier + delta + decks.length) % decks.length);
  const { address, isLocalWallet } = useSolanaWallet();
  const { balances } = useBalances();
  const { decks: vaultDecks, ready } = useDecks();
  const [dateLabel, setDateLabel] = useState("");
  useEffect(() => {
    setDateLabel(new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }));
  }, []);

  const gasReady = balances.sol >= 0.1;
  const tokenReady = balances.tusd >= 10_000_000n;
  const deckReady = vaultDecks.length > 0;

  function fullscreen() {
    try {
      document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    } catch {}
  }

  return (
    <div className="cm-menu cm-command">
      <header className="cmd-head">
        <div>
          <span className="cmd-kicker">Night circuit · Season 01</span>
          <h1>
            Pick the deck.
            <br />
            <em>Write the result.</em>
          </h1>
        </div>
        <div className="cmd-head-right">
          {dateLabel && <span className="cmd-date">{dateLabel}</span>}
          <button type="button" className="cmd-icon" onClick={fullscreen} aria-label="Toggle fullscreen">
            <ArrowUpRight size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="cmd-icon"
            onClick={onAudio}
            aria-label={audio ? "Mute sound" : "Enable sound"}
          >
            {audio ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
          </button>
        </div>
      </header>

      <div className="cmd-grid">
        <section className="cmd-stage" aria-label="Deck selector and match launch">
          <div className="cmd-stage-head">
            <span>Selected lineup</span>
            <span>{String(tier + 1).padStart(2, "0")} / 03</span>
          </div>
          <div className="cmd-art">
            <div className="cmd-fan">
              {[deck.cards[1], deck.cards[0], deck.cards[2]].map((id, index) => (
                <div key={id} className="cmd-fan-card" style={{ "--i": index - 1 } as React.CSSProperties}>
                  <HoloCard rarity={cardById(id).rarity}>
                    <img src={cardById(id).src} alt={cardById(id).name} width={164} height={226} draggable={false} />
                  </HoloCard>
                </div>
              ))}
            </div>
            <div className="cmd-picker" style={{ "--tier": deck.color } as React.CSSProperties}>
              <button type="button" onClick={() => step(-1)} aria-label="Previous deck">
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <div>
                <small>{deck.name} class</small>
                <b>{deck.subtitle}</b>
              </div>
              <button type="button" onClick={() => step(1)} aria-label="Next deck">
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="cmd-stage-foot">
            <div className="cmd-trait">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>
                <b>8-card formation</b>
                <small>3 active · 5 reserve</small>
              </span>
            </div>
            <div className="cmd-trait">
              <Flame size={16} aria-hidden="true" />
              <span>
                <b>First to 3 points</b>
                <small>KO points win</small>
              </span>
            </div>
            <div className="cmd-trait">
              <LockKeyhole size={16} aria-hidden="true" />
              <span>
                <b>Private rollup</b>
                <small>Commit & settle to L1</small>
              </span>
            </div>
          </div>

          <div className="cmd-ctas">
            <Link className="cmd-battle" href={`/play?tier=${tier}`}>
              <Swords size={17} aria-hidden="true" />
              <span>Find live rival</span>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link className="cmd-practice" href={`/play?mode=practice&tier=${tier}`}>
              <Zap size={16} aria-hidden="true" />
              <span>Practice onchain</span>
            </Link>
          </div>
          <p className="cmd-fine">
            Live matches run rank-only until your deck holds escrow. Practice matches still settle onchain and update Elo.
          </p>
        </section>

        <aside className="cmd-runway" aria-label="Account status">
          <div className="cmd-pass">
            <div className="cmd-pass-top">
              <span>Access pass</span>
              <span className="cmd-pass-dot" aria-hidden="true" />
            </div>
            <div className="cmd-holder">
              <span className={`cmd-avatar ${isLocalWallet ? "local" : ""}`}>
                {isLocalWallet ? (
                  <KeyRound size={16} aria-hidden="true" />
                ) : (
                  <Wallet size={16} aria-hidden="true" />
                )}
              </span>
              <div>
                <b>
                  {address?.slice(0, 6)}…{address?.slice(-4)}
                </b>
                <small>{isLocalWallet ? "Browser Devnet pass" : "Connected Solana wallet"}</small>
              </div>
            </div>
            <div className="cmd-wallet-row">
              <div>
                <span>Gas</span>
                <b>{balances.sol.toFixed(2)} SOL</b>
              </div>
              <div>
                <span>Test USD</span>
                <b>{fmtUsd(balances.tusd)}</b>
              </div>
              <div>
                <span>Decks</span>
                <b>{ready ? vaultDecks.length : "…"}</b>
              </div>
            </div>
          </div>

          <div className="cmd-checklist">
            <div className="cmd-checklist-head">
              <span>Ready check</span>
              <span>{[gasReady, tokenReady, deckReady].filter(Boolean).length} / 3</span>
            </div>
            <div className={gasReady ? "done" : ""}>
              <i>{gasReady ? "✓" : "1"}</i>
              <span>
                <b>Devnet gas</b>
                <small>{gasReady ? "Funded by the gas station" : "Waiting for 1 SOL airdrop"}</small>
              </span>
            </div>
            <div className={tokenReady ? "done" : ""}>
              <i>{tokenReady ? "✓" : "2"}</i>
              <span>
                <b>Playable collateral</b>
                <small>{tokenReady ? "10 tUSD minimum reached" : "Claim test tUSD at the vault"}</small>
              </span>
            </div>
            <div className={deckReady ? "done" : ""}>
              <i>{deckReady ? "✓" : "3"}</i>
              <span>
                <b>Soulbound deck</b>
                <small>
                  {deckReady
                    ? `${vaultDecks.length} deck${vaultDecks.length === 1 ? "" : "s"} in your vault`
                    : "Open the free starter pack"}
                </small>
              </span>
            </div>
            {!deckReady ? (
              <Link href="/play?mode=practice" className="cmd-next">
                Open free pack <ArrowRight size={14} aria-hidden="true" />
              </Link>
            ) : !tokenReady ? (
              <Link href="/deposit" className="cmd-next">
                Claim test tUSD <ArrowRight size={14} aria-hidden="true" />
              </Link>
            ) : (
              <button type="button" className="cmd-next" onClick={onBattle}>
                Quick offline practice <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>

          <Link className="cmd-vault" href="/decks">
            <span className="cmd-vault-icon">
              <Vault size={17} aria-hidden="true" />
            </span>
            <span>
              <b>Your vault</b>
              <small>Escrow, yield, and principal</small>
            </span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        </aside>
      </div>

      <section className="cmd-modes" aria-label="Play modes">
        <Link href={`/play?mode=practice&tier=${tier}`}>
          <div className="cmd-mode-top">
            <span className="cmd-mode-num">01</span>
            <Swords size={18} aria-hidden="true" />
          </div>
          <div>
            <b>House bot</b>
            <p>Onchain practice with deterministic TEE replay and real rating movement.</p>
          </div>
        </Link>
        <Link href="/packs">
          <div className="cmd-mode-top">
            <span className="cmd-mode-num">02</span>
            <Package size={18} aria-hidden="true" />
          </div>
          <div>
            <b>Booster packs</b>
            <p>Open free local packs and browse all 102 cards across three classes.</p>
          </div>
        </Link>
        <Link href="/collection">
          <div className="cmd-mode-top">
            <span className="cmd-mode-num">03</span>
            <Layers size={18} aria-hidden="true" />
          </div>
          <div>
            <b>Collection</b>
            <p>Inspect every card, rarity tier, and deck slot in your archive.</p>
          </div>
        </Link>
        <Link href="/pool">
          <div className="cmd-mode-top">
            <span className="cmd-mode-num">04</span>
            <CircleDollarSign size={18} aria-hidden="true" />
          </div>
          <div>
            <b>Yield desk</b>
            <p>Provide tUSD / tGOLD liquidity and track reference pool rates.</p>
          </div>
        </Link>
      </section>

      <footer className="cmd-footer">
        <span>
          <Coins size={14} aria-hidden="true" /> {BRAND} runs on Solana Devnet. No real funds at risk.
        </span>
        <span>MagicBlock PER · Ephemeral VRF · Token-2022</span>
      </footer>
    </div>
  );
}

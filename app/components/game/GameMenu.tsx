"use client";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Coins,
  Flame,
  Layers,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  Swords,
  Vault,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import { fmtUsd } from "@/lib/contracts";
import { cardById, decks } from "@/lib/game/catalog";
import { useBalances } from "@/lib/useBalances";
import { useDecks } from "@/lib/useDecks";
import { useSolanaWallet } from "@/lib/wallet";
import { BRAND } from "@/lib/brand";
import HoloCard from "./HoloCard";

/** Title screen: shown once per browser session, then the menu takes over until the tab is closed. */
export function StartScreen({ onStart }: { onStart: () => void }) {
  return (
    <button className="start-screen start-banner-screen" onClick={onStart} aria-label="Tap to start">
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Lilita+One&display=swap" />
      <img className="start-banner" src="/trumpd-banner.jpg" alt="Trumpd: collect, build, battle" draggable={false} />
      <span className="start-tap">Tap to start</span>
    </button>
  );
}

/** Season command center: choose a deck, see account runway, and move into a mode. */
export function MainMenu({ tier, onTier, onBattle, audio, onAudio }: { tier: number; onTier: (t: number) => void; onBattle: () => void; audio: boolean; onAudio: () => void }) {
  const deck = decks[tier];
  const step = (delta: number) => onTier((tier + delta + decks.length) % decks.length);
  const { address, isLocalWallet } = useSolanaWallet();
  const { balances } = useBalances();
  const { decks: vaultDecks, ready } = useDecks();
  const gasReady = balances.sol >= 0.1;
  const tokenReady = balances.tusd >= 10_000_000n;
  const deckReady = vaultDecks.length > 0;

  function fullscreen() {
    try { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); } catch {}
  }

  return (
    <div className="cm-menu cm-command">
      <header className="cmd-head">
        <div>
          <span className="cmd-kicker"><i /> NIGHT CIRCUIT · SEASON 01</span>
          <h1>Pick the deck.<br /><em>Write the result.</em></h1>
        </div>
        <div className="cmd-head-right">
          <span className="cmd-date">{new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</span>
          <button className="cmd-icon" onClick={fullscreen} aria-label="Fullscreen"><ArrowUpRight size={16} /></button>
          <button className="cmd-icon" onClick={onAudio} aria-label={audio ? "Mute sound" : "Enable sound"}>{audio ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>
        </div>
      </header>

      <div className="cmd-grid">
        <section className="cmd-stage">
          <div className="cmd-stage-head"><span>TONIGHT&apos;S LINEUP</span><span>{String(tier + 1).padStart(2, "0")} / 03</span></div>
          <div className="cmd-art">
            <span className="cmd-glow" />
            <div className="cmd-fan">
              {[deck.cards[1], deck.cards[0], deck.cards[2]].map((id, index) => (
                <div key={id} className="cmd-fan-card" style={{ "--i": index - 1 } as React.CSSProperties}>
                  <HoloCard rarity={cardById(id).rarity}><img src={cardById(id).src} alt={cardById(id).name} draggable={false} /></HoloCard>
                </div>
              ))}
            </div>
            <div className="cmd-picker" style={{ "--tier": deck.color } as React.CSSProperties}>
              <button onClick={() => step(-1)} aria-label="Previous deck"><ChevronLeft size={20} /></button>
              <div><small>ACTIVE DECK / {deck.name.toUpperCase()}</small><b>{deck.subtitle}</b></div>
              <button onClick={() => step(1)} aria-label="Next deck"><ChevronRight size={20} /></button>
            </div>
          </div>
          <div className="cmd-stage-foot">
            <div className="cmd-trait"><ShieldCheck size={15} /><span><b>8-card formation</b><small>3 active · 5 reserve</small></span></div>
            <div className="cmd-trait"><Flame size={15} /><span><b>First to 3</b><small>KO points win</small></span></div>
            <div className="cmd-trait"><LockKeyhole size={15} /><span><b>Private rollup</b><small>Commit, settle to L1</small></span></div>
          </div>
          <div className="cmd-ctas">
            <Link className="cmd-battle" href={`/play?tier=${tier}`}><Swords size={18} /><span>Find a live rival</span><ArrowRight size={17} /></Link>
            <Link className="cmd-practice" href={`/play?mode=practice&tier=${tier}`}><Zap size={16} /><span>Practice onchain</span></Link>
          </div>
          <p className="cmd-fine">Live battles are rank-only until your deck earns escrow. Practice still settles onchain and moves Elo.</p>
        </section>

        <aside className="cmd-runway">
          <div className="cmd-pass">
            <div className="cmd-pass-top"><span>ACCESS PASS</span><span className="cmd-pass-dot" /></div>
            <div className="cmd-holder">
              <span className={`cmd-avatar ${isLocalWallet ? "local" : ""}`}><Sparkles size={18} /></span>
              <div><b>{address?.slice(0, 6)}…{address?.slice(-4)}</b><small>{isLocalWallet ? "Browser Devnet pass" : "Connected Solana wallet"}</small></div>
            </div>
            <div className="cmd-wallet-row">
              <div><span>GAS</span><b>{balances.sol.toFixed(2)} SOL</b></div>
              <div><span>TEST USD</span><b>{fmtUsd(balances.tusd)}</b></div>
              <div><span>DECKS</span><b>{ready ? vaultDecks.length : "…"}</b></div>
            </div>
          </div>

          <div className="cmd-checklist">
            <div className="cmd-checklist-head"><span>PLAY READY</span><span>{[gasReady, tokenReady, deckReady].filter(Boolean).length} / 3</span></div>
            <div className={gasReady ? "done" : ""}><i>{gasReady ? "✓" : "1"}</i><span><b>Devnet gas</b><small>{gasReady ? "Funded by the gas station" : "Waiting for the 1 SOL airdrop"}</small></span></div>
            <div className={tokenReady ? "done" : ""}><i>{tokenReady ? "✓" : "2"}</i><span><b>Playable collateral</b><small>{tokenReady ? "10 tUSD minimum reached" : "Claim test tUSD at the vault"}</small></span></div>
            <div className={deckReady ? "done" : ""}><i>{deckReady ? "✓" : "3"}</i><span><b>Soulbound deck</b><small>{deckReady ? `${vaultDecks.length} deck${vaultDecks.length === 1 ? "" : "s"} in your vault` : "Open the free starter pack"}</small></span></div>
            {!deckReady ? (
              <Link href="/play?mode=practice" className="cmd-next">Open free pack <ArrowRight size={14} /></Link>
            ) : !tokenReady ? (
              <Link href="/deposit" className="cmd-next">Claim test tUSD <ArrowRight size={14} /></Link>
            ) : (
              <button className="cmd-next" onClick={onBattle}>Enter the arena <ArrowRight size={14} /></button>
            )}
          </div>

          <Link className="cmd-vault" href="/decks">
            <span className="cmd-vault-icon"><Vault size={18} /></span>
            <span><b>Your vault</b><small>Escrow, yield & principal</small></span>
            <ArrowUpRight size={15} />
          </Link>
        </aside>
      </div>

      <section className="cmd-modes" aria-label="Play modes">
        <Link href={`/play?mode=practice&tier=${tier}`}><span className="cmd-mode-num">01</span><Swords size={18} /><div><b>House bot</b><p>Onchain practice. Real TEE replay, real rating change, zero stake.</p></div><ArrowUpRight size={15} /></Link>
        <Link href="/packs"><span className="cmd-mode-num">02</span><Layers size={18} /><div><b>Booster packs</b><p>Collect 102 cards across three tactical classes.</p></div><ArrowUpRight size={15} /></Link>
        <Link href="/collection"><span className="cmd-mode-num">03</span><Sparkles size={18} /><div><b>Collection</b><p>Inspect every card, rarity and class in your archive.</p></div><ArrowUpRight size={15} /></Link>
        <Link href="/pool"><span className="cmd-mode-num">04</span><CircleDollarSign size={18} /><div><b>Yield desk</b><p>Provide tUSD liquidity and watch the oracle-backed rate.</p></div><ArrowUpRight size={15} /></Link>
      </section>

      <footer className="cmd-footer">
        <span><Coins size={13} /> {BRAND} runs on Devnet. No real funds at risk.</span>
        <span>MagicBlock PER · VRF · Token-2022</span>
      </footer>
    </div>
  );
}

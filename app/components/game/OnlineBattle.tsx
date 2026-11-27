"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { ArrowRight, Swords, Trophy, Volume2, VolumeX } from "lucide-react";
import { baseConnection } from "@/lib/chain";
import { PROGRAM_ID, ZERO_PUBKEY, cards, getProgram, TIERS } from "@/lib/contracts";
import { simulateWithLogWasm, type EngineAction } from "@/lib/engine";
import { deckPda } from "@/lib/pda";
import { buildDepositDeckTx, buildFaucetDripTx } from "@/lib/tx";
import { track } from "@/lib/track";
import { useSolanaWallet } from "@/lib/wallet";
import { battleTiming, type AttackCue } from "@/lib/game/choreography";
import { cardById, decks as artDecks } from "@/lib/game/catalog";
import type { BattleState, Fighter, Side as BattleSide } from "@/lib/game/simulation";
import { enableSound, sound } from "@/lib/game/sound";
import BattleBoard from "./BattleBoard";
import { AttackCinematic, BattleOpening } from "./BattleChoreography";
import type { EffectEvent } from "./BattleEffects";
import HoloCard from "./HoloCard";

const CardTheater = dynamic(() => import("./CardTheater"), { ssr: false });

/** The card art shown for an onchain card: the art deck of its tier, in the same position. */
export function artFor(cardId: number) {
  const c = cards.find((x) => x.id === cardId);
  const tier = c?.tier ?? 0;
  const idx = cards
    .filter((x) => x.tier === tier)
    .sort((a, b) => a.id - b.id)
    .findIndex((x) => x.id === cardId);
  return cardById(artDecks[tier].cards[Math.max(0, idx)]);
}

const lineup = (tier: number) => cards.filter((c) => c.tier === tier).sort((a, b) => a.id - b.id);
const maxHp = (cardId: number) => (cards.find((c) => c.id === cardId)?.hp ?? 30) * 50;

export function SearchingAnim({ tier }: { tier: number }) {
  const ids = artDecks[tier].cards.slice(0, 6);
  return (
    <div className="ob-search" aria-hidden>
      <div className="ob-radar" />
      <div className="ob-ring">
        {ids.map((id, i) => (
          <img key={id} src={cardById(id).src} alt="" style={{ "--i": i } as React.CSSProperties} draggable={false} />
        ))}
      </div>
    </div>
  );
}

export function VsSlam({ myTier, theirTier, them }: { myTier: number; theirTier?: number; them: string }) {
  const mine = cardById(artDecks[myTier].cards[0]);
  const theirs = cardById(artDecks[theirTier ?? (myTier + 2) % 3].cards[0]);
  return (
    <div className="ob-vs" aria-hidden>
      <div className="ob-vs-card left"><HoloCard rarity="Holo Rare"><img src={mine.src} alt="" draggable={false} /></HoloCard><b>YOU</b></div>
      <div className="ob-vs-flash">VS</div>
      <div className="ob-vs-card right"><HoloCard rarity="Holo Rare"><img src={theirs.src} alt="" draggable={false} /></HoloCard><b>{them}</b></div>
    </div>
  );
}

const AMOUNT = 10_000_000n; // 10 tUSD, vault minimum (6 decimals)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Free starter pack on Solana Devnet: gas from the server, claim testnet tUSD, then mint the Soulbound Token-2022 DeckNFT. */
export function StarterPack({ onDone }: { onDone: () => void }) {
  const { address, pubkey, sendTx } = useSolanaWallet();
  const [step, setStep] = useState<"idle" | "gas" | "claim" | "mint" | "reveal">("idle");
  const [tier, setTier] = useState(0);
  const [err, setErr] = useState("");
  const label = {
    idle: "",
    gas: "Getting Devnet SOL for rent & fees…",
    claim: "Claiming your free tUSD…",
    mint: "Minting your deck…",
    reveal: "",
  }[step];

  async function open() {
    if (!address || !pubkey) return;
    setErr("");
    const t = crypto.getRandomValues(new Uint8Array(1))[0] % 3;
    setTier(t);
    track("action", { name: "starter pack opened" });
    try {
      const conn = baseConnection();
      setStep("gas");
      await fetch("/api/starter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address }),
      }).catch(() => null);
      for (let i = 0; i < 20 && (await conn.getBalance(pubkey, "confirmed")) < Math.round(0.015 * LAMPORTS_PER_SOL); i++) {
        await sleep(1500);
      }
      if ((await conn.getBalance(pubkey, "confirmed")) < Math.round(0.015 * LAMPORTS_PER_SOL)) {
        throw new Error(`Needs ~0.02 Devnet SOL for rent. Fund ${address.slice(0, 6)}… at https://faucet.solana.com`);
      }
      setStep("claim");
      await sendTx(() => buildFaucetDripTx(pubkey, 0), conn).catch((e) => {
        if (!String(e).includes("Cooldown")) throw e;
      });
      setStep("mint");
      await sendTx(() => buildDepositDeckTx(pubkey, t, 0, AMOUNT), conn);
      setStep("reveal");
      track("action", { name: "starter pack minted", detail: TIERS[t] });
      setTimeout(onDone, 3200);
    } catch (e) {
      setStep("idle");
      const msg = e instanceof Error ? e.message.split("\n")[0] : "Could not complete starter pack mint. Check your Devnet SOL balance and try again.";
      setErr(msg);
      track("action", { name: "starter pack failed", detail: msg.slice(0, 160) });
    }
  }

  if (step === "reveal") {
    const ids = artDecks[tier].cards.slice(0, 3);
    return (
      <>
        <div className="ob-burst" aria-hidden />
        <h2 className="ob-reveal-title">{TIERS[tier]} deck unlocked</h2>
        <div className="ob-reveal">
          {ids.map((id, i) => (
            <div key={id} className="ob-reveal-card" style={{ "--i": i - 1 } as React.CSSProperties}>
              <HoloCard rarity="Holo Rare"><img src={cardById(id).src} alt={cardById(id).name} draggable={false} /></HoloCard>
            </div>
          ))}
        </div>
        <p>Your Token-2022 Deck NFT is minted on Solana Devnet. Preparing match…</p>
      </>
    );
  }

  const busy = step !== "idle";
  return (
    <>
      <h2>Your free starter pack</h2>
      <div className={`ob-pack ${busy ? "shaking" : ""}`}>
        <img src={artDecks[busy ? tier : 1].pack} alt="" draggable={false} />
      </div>
      <p>{busy ? label : "Every player gets one free starter pack. It mints as a soulbound Token-2022 battle deck on Solana Devnet."}</p>
      <button type="button" className="qm-btn" disabled={busy || !address} onClick={open}>
        {busy ? "Opening…" : "Open free pack"}
      </button>
      {busy && <small>Approve each transaction in your Solana wallet.</small>}
      {err && <p className="err" aria-live="polite">{err}</p>}
    </>
  );
}

const show = (n: number) => Math.round(n / 10);
const fighterOf = (cardId: number, hp: number): Fighter => ({
  id: artFor(cardId).id,
  hp: show(Math.max(0, hp)),
  maxHp: show(maxHp(cardId)),
  energy: 1,
});

type SideTrack = { slots: number[]; hp: Record<number, number>; focus: number; entered: Set<number>; kos: number };
const startSide = (tier: number): SideTrack => {
  const ids = lineup(tier).map((c) => c.id);
  return {
    slots: ids.slice(0, 3),
    hp: Object.fromEntries(ids.map((id) => [id, maxHp(id)])),
    focus: 0,
    entered: new Set(ids.slice(0, 3)),
    kos: 0,
  };
};

const sideView = (t: SideTrack, tier: number): BattleSide => {
  const active = t.slots[t.focus];
  return {
    active: fighterOf(active, t.hp[active]),
    bench: t.slots.filter((_, i) => i !== t.focus).map((id) => fighterOf(id, t.hp[id])),
    hand: lineup(tier).map((c) => c.id).filter((id) => !t.entered.has(id)).map((id) => artFor(id).id),
    points: Math.min(3, t.kos),
  };
};

const cloneTrack = (t: SideTrack[]) =>
  t.map((x) => ({ ...x, slots: [...x.slots], hp: { ...x.hp }, entered: new Set(x.entered) }));

function aim(prev: SideTrack[], a: EngineAction): SideTrack[] {
  const next = cloneTrack(prev);
  const own = next[Number(a.side)], opp = next[1 - Number(a.side)];
  own.slots[Number(a.slot)] = Number(a.cardId);
  own.focus = Number(a.slot);
  opp.slots[Number(a.targetSlot)] = Number(a.targetCardId);
  opp.focus = Number(a.targetSlot);
  return next;
}

function step(prev: SideTrack[], a: EngineAction): SideTrack[] {
  const kind = Number(a.kind);
  const next = kind === 0 ? aim(prev, a) : cloneTrack(prev);
  const own = next[Number(a.side)], opp = next[1 - Number(a.side)];
  if (kind === 0) {
    const before = opp.hp[Number(a.targetCardId)];
    opp.hp[Number(a.targetCardId)] = Number(a.targetHpAfter);
    own.hp[Number(a.cardId)] = Number(a.selfHpAfter);
    if (before > 0 && Number(a.targetHpAfter) <= 0) own.kos++;
  } else if (kind === 1) {
    own.hp[Number(a.targetCardId)] = Number(a.targetHpAfter);
  } else {
    own.slots[Number(a.slot)] = Number(a.cardId);
    own.entered.add(Number(a.cardId));
    own.hp[Number(a.cardId)] = Number(a.selfHpAfter) || own.hp[Number(a.cardId)];
  }
  return next;
}

/**
 * Replays a settled Solana/MagicBlock match from its VRF+PER seed using the shared Rust WASM engine (/engine.wasm),
 * matching the onchain Crank / Anchor battle bit-for-bit.
 */
export function OnchainBattle({
  id,
  m,
  me,
  practice = false,
  onDone,
}: {
  id: bigint;
  m: any;
  me: string;
  practice?: boolean;
  onDone: () => void;
}) {
  const playerA = m.playerA?.toBase58?.() ?? String(m.playerA);
  const playerB = m.playerB?.toBase58?.() ?? String(m.playerB);
  const winnerStr = m.winner?.toBase58?.() ?? String(m.winner ?? ZERO_PUBKEY);
  const meSide = playerA === me ? 0 : 1;

  const [tiers, setTiers] = useState<[number, number] | null>(null);
  const [actions, setActions] = useState<EngineAction[]>([]);
  const [phase, setPhase] = useState<"intro" | "opening" | "battle" | "result">("intro");
  const [openingStage, setOpeningStage] = useState("versus");
  const [trackState, setTrackState] = useState<SideTrack[] | null>(null);
  const [round, setRound] = useState(1);
  const [mover, setMover] = useState(-1);
  const [attack, setAttack] = useState<"player" | "opponent">();
  const [effect, setEffect] = useState<EffectEvent>();
  const [knockout, setKnockout] = useState<"player" | "opponent">();
  const [cue, setCue] = useState<AttackCue>();
  const [point, setPoint] = useState<"player" | "opponent" | null>(null);
  const [banner, setBanner] = useState("");
  const [inspect, setInspect] = useState<number[] | null>(null);
  const [audio, setAudio] = useState(false);
  const [fast, setFast] = useState(false);
  const speed = useRef(1);
  speed.current = fast ? 2 : 1;

  useEffect(() => {
    let cancel = false;
    (async () => {
      const tA = Number(m.tierA ?? 0);
      const tB = Number(m.tierB ?? 0);
      let resolvedTiers: [number, number] = [tA, tB];
      try {
        const prog = getProgram(baseConnection());
        const [dA, dB] = await Promise.all([
          (prog.account as any).deckAccount.fetchNullable(deckPda(BigInt(m.deckA.toString()), PROGRAM_ID)),
          (prog.account as any).deckAccount.fetchNullable(deckPda(BigInt(m.deckB.toString()), PROGRAM_ID)),
        ]);
        if (dA && dB) resolvedTiers = [Number(dA.tier), Number(dB.tier)];
      } catch {}
      const sim = await simulateWithLogWasm(m.seed, resolvedTiers[0], resolvedTiers[1]);
      if (cancel) return;
      setTiers(resolvedTiers);
      setActions(sim.actions);
      setTrackState([startSide(resolvedTiers[0]), startSide(resolvedTiers[1])]);
    })();
    return () => {
      cancel = true;
    };
  }, [id.toString()]); // eslint-disable-line

  const who = (side: number) => (side === meSide ? "player" : "opponent");
  const draw = winnerStr === ZERO_PUBKEY;
  const won = !draw && winnerStr === me;

  function finish() {
    setPhase("result");
    setBanner("");
    setCue(undefined);
    setAttack(undefined);
    setKnockout(undefined);
    setPoint(null);
    if (won) {
      setEffect({ id: Date.now(), kind: "victory", target: "player" });
      sound("rare");
    }
  }

  function skip() {
    if (!tiers || !actions.length) return;
    setTrackState(actions.reduce(step, [startSide(tiers[0]), startSide(tiers[1])]));
    setRound(Number(actions[actions.length - 1].round));
    finish();
  }

  useEffect(() => {
    if (phase !== "battle" || !tiers || !actions.length) return;
    let live = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const pause = (ms: number) =>
      new Promise<void>((r) => {
        timers.push(setTimeout(r, ms / speed.current));
      });
    (async () => {
      let t = [startSide(tiers[0]), startSide(tiers[1])];
      setTrackState(t);
      const opened = new Set<number>();
      let prevRound = 0;
      for (const a of actions) {
        const side = Number(a.side), kind = Number(a.kind), r = Number(a.round);
        if (r !== prevRound) {
          prevRound = r;
          setRound(r);
          setBanner(r === 1 ? "Battle start" : `Round ${r}`);
          sound("turn");
          await pause(1100);
          if (!live) return;
          setBanner("");
        }
        if (kind === 0) {
          const attacker = who(side), defender = who(1 - side);
          const ko = t[1 - side].hp[Number(a.targetCardId)] > 0 && Number(a.targetHpAfter) <= 0;
          const cinematic = !opened.has(side) || ko;
          opened.add(side);
          t = aim(t, a);
          setTrackState(t);
          setMover(side);
          if (cinematic) {
            setCue({ id: Date.now(), cardId: artFor(Number(a.cardId)).id, side: attacker, tier: tiers[side], strong: !!a.crit });
            sound("flip");
            await pause(battleTiming.attackImpact - 300);
            if (!live) return;
            setAttack(attacker);
            await pause(300);
            if (!live) return;
            setCue(undefined);
          } else {
            setAttack(attacker);
            await pause(260);
            if (!live) return;
          }
          t = step(t, a);
          setTrackState(t);
          setEffect({
            id: Date.now(),
            kind: "hit",
            target: defender,
            amount: a.dodged ? 0 : show(Number(a.damage)),
            color: a.crit ? 0xff5f6d : undefined,
          });
          sound("hit");
          if (ko) setKnockout(defender);
          await pause(320);
          if (!live) return;
          setAttack(undefined);
          if (ko) {
            await pause(battleTiming.knockout - 320);
            if (!live) return;
            setKnockout(undefined);
            if (t[side].kos <= 3) {
              setPoint(attacker);
              sound("rare");
              await pause(battleTiming.pointEnd - battleTiming.pointStart);
              if (!live) return;
              setPoint(null);
            }
          }
          await pause(cinematic ? 700 : 340);
          if (!live) return;
        } else if (kind === 1) {
          t = step(t, a);
          setTrackState(t);
          setEffect({ id: Date.now(), kind: "heal", target: who(side), amount: show(Number(a.damage)) });
          await pause(450);
          if (!live) return;
        } else {
          t = step(t, a);
          setTrackState(t);
          sound("flip");
          await pause(300);
          if (!live) return;
        }
      }
      await pause(600);
      if (live) finish();
    })();
    return () => {
      live = false;
      timers.forEach(clearTimeout);
    };
  }, [phase, actions.length, Boolean(tiers)]); // eslint-disable-line

  const state: BattleState | null =
    trackState && tiers
      ? {
          player: sideView(trackState[meSide], tiers[meSide]),
          opponent: sideView(trackState[1 - meSide], tiers[1 - meSide]),
          turn: round,
          energyUsed: true,
          winner: phase === "result" ? (won ? "player" : "opponent") : null,
        }
      : null;

  const rival = meSide === 0 ? playerB : playerA;
  const rivalName = practice ? "BOT" : rival ? rival.slice(0, 4).toUpperCase() : "RIVAL";
  const status =
    phase === "result"
      ? "MATCH COMPLETE"
      : phase !== "battle"
        ? "YOUR LINEUP"
        : !actions.length
          ? "LOADING WASM"
          : mover === meSide
            ? "YOUR MOVE"
            : "OPPONENT'S MOVE";
  const myLineup = tiers ? lineup(tiers[meSide]).map((c) => artFor(c.id).id) : [];

  return (
    <div className="arena-page game-fullscreen">
      <div className="arena-layout">
        <section className="arena-center">
          <div className="match-toolbar">
            <span><Swords size={14} />{practice ? "Practice" : "Match"} #{String(id)}</span>
            <span className="match-status"><i />{status}</span>
            <button className="text-button" onClick={() => setFast(!fast)} disabled={phase !== "battle"}>
              {fast ? "2×" : "1×"}
            </button>
            <button className="text-button" onClick={skip} disabled={phase === "result" || !actions.length}>
              SKIP ▶
            </button>
            <button
              className="text-button game-sound"
              aria-label={audio ? "Mute sound" : "Enable sound"}
              onClick={() => {
                setAudio(!audio);
                enableSound(!audio);
              }}
            >
              {audio ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
          </div>
          <div className="board-surround">
            {state ? (
              <BattleBoard
                state={state}
                tier={tiers![meSide]}
                opponentTier={tiers![1 - meSide]}
                opponentName={rivalName}
                opponentTag={practice ? "Practice bot" : "Online rival"}
                phase={phase}
                onInspect={setInspect}
                banner={banner}
                attack={attack}
                effect={effect}
                knockout={knockout}
                openingStage={phase === "opening" ? openingStage : "done"}
              >
                {phase === "opening" && (
                  <BattleOpening opponent={rivalName} onDone={() => setPhase("battle")} onStage={setOpeningStage} />
                )}
                {cue && <AttackCinematic cue={cue} />}
                {point && (
                  <div className={`point-overlay ${point}`}>
                    <div className="point-medal"><Trophy size={28} /></div>
                    <h2>+1 point!</h2>
                    <div className="point-ribbon" />
                    <p>{point === "player" ? "YOU" : rivalName}</p>
                    <div className="big-score">
                      {[0, 1, 2].map((i) => (
                        <span key={i} className={state[point].points > i ? "won" : ""}>{i + 1}</span>
                      ))}
                    </div>
                  </div>
                )}
                {phase === "result" && (
                  <div className="result-overlay">
                    <div className="result-glow" />
                    <span className="eyebrow">{practice ? "PRACTICE" : "ONCHAIN"} MATCH #{String(id)}</span>
                    <Trophy size={45} />
                    <h2>{draw ? "Draw." : won ? "Victory!" : "Well played."}</h2>
                    <p>
                      {draw
                        ? "Nobody fell this time."
                        : won
                          ? "Settled on Solana Devnet. Your rating goes up."
                          : "Settled on Solana Devnet. Every battle is a chance to grow."}
                    </p>
                    <img src={cardById(state.player.active.id).src} alt={cardById(state.player.active.id).name} />
                    <div className="result-score">
                      <b>{trackState![meSide].kos}</b><span>—</span><b>{trackState![1 - meSide].kos}</b>
                    </div>
                    <button className="primary-button" onClick={onDone}>
                      Continue<ArrowRight size={17} />
                    </button>
                  </div>
                )}
              </BattleBoard>
            ) : (
              <p className="ob-loading">Verifying battle replay with Rust WASM engine…</p>
            )}
          </div>
        </section>
      </div>
      {phase === "intro" && tiers && <CardTheater ids={myLineup} onDone={() => setPhase("opening")} />}
      {inspect && <CardTheater ids={inspect} title="A closer look" inspection onDone={() => setInspect(null)} />}
    </div>
  );
}

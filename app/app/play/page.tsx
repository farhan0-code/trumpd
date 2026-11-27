"use client";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PublicKey } from "@solana/web3.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TxButton } from "@/components/TxButton";
import { DELEGATION_PROGRAM_ID, baseConnection, teeConnection } from "@/lib/chain";
import { PROGRAM_ID, TIERS, ZERO_PUBKEY, getProgram } from "@/lib/contracts";
import { configPda, matchPda, playerPda } from "@/lib/pda";
import { advanceMatchFlow } from "@/lib/teeClient";
import { track } from "@/lib/track";
import { buildAcceptChallengeTx, buildCreateChallengeTx, buildExpireChallengeTx } from "@/lib/tx";
import { useDecks } from "@/lib/useDecks";
import { useSolanaWallet } from "@/lib/wallet";
import { OnchainBattle, SearchingAnim, StarterPack, VsSlam } from "@/components/game/OnlineBattle";

/** How many recent matches to scan for open challenges and the player's own matches. */
const SCAN = 40;
const TTL = 3600;
const short = (a?: string) => (a ? `${a.slice(0, 5)}…${a.slice(-4)}` : "");

/**
 * Online quick match, fully onchain on Solana Devnet + MagicBlock PER (TEE + VRF + Cranks):
 * join an open challenge from another player or open one, then resolve via TEE/VRF/crank, replay, and show the result.
 */
function QuickMatch() {
  const { pubkey, address: liveAddress, openWalletModal, sendTx, signMessage } = useSolanaWallet();
  // Keep the last known address while a wallet signature window briefly drops it, so the screen never resets.
  const lastAddress = useRef<string>();
  if (liveAddress) lastAddress.current = liveAddress;
  const address = liveAddress ?? lastAddress.current;
  const me = address ?? "";
  const qc = useQueryClient();

  const params = useSearchParams();
  const tier = Number(params.get("tier") ?? 0);
  const { decks, ready, refetch: refetchDecks } = useDecks();
  const live = decks.filter((d) => !d.retired);
  const idle = live.filter((d) => d.activeMatch === 0n && d.locked === 0n);
  const deck = idle.find((d) => d.tier === tier) ?? idle[0] ?? live.find((d) => d.tier === tier) ?? live[0];

  const botQ = useQuery({
    queryKey: ["practice-bot-address"],
    staleTime: Infinity,
    queryFn: async () => {
      const r = await fetch("/api/bot").then((x) => x.json()).catch(() => ({}));
      return (r?.address as string | null) ?? "";
    },
  });
  const BOT = botQ.data ?? "";
  const practice = params.get("mode") === "practice" && !!BOT;

  const [practiceMatchId, setPracticeMatchId] = useState<string>("");

  const q = useQuery({
    queryKey: ["quick-match", me],
    enabled: Boolean(address),
    refetchInterval: 1200,
    queryFn: async () => {
      const base = baseConnection();
      const prog = getProgram(base, pubkey);
      const teeProg = getProgram(teeConnection(), pubkey);
      const cfg = await (prog.account as any).protocolConfig.fetchNullable(configPda(PROGRAM_ID));
      const n = Number(cfg?.matchCount?.toString() ?? "0");
      const ids = Array.from({ length: Math.min(n, SCAN) }, (_, i) => BigInt(n - i));
      const pdas = ids.map((id) => matchPda(id, PROGRAM_ID));
      const infos = pdas.length ? await base.getMultipleAccountsInfo(pdas, "confirmed") : [];

      const decoded = await Promise.all(
        ids.map(async (id, i) => {
          const info = infos[i];
          if (!info) return null;
          const delegated = info.owner.equals(DELEGATION_PROGRAM_ID);
          let m: any = null;
          try {
            if (delegated) {
              m = await Promise.race([
                (teeProg.account as any).matchAccount.fetchNullable(pdas[i]),
                new Promise<null>((r) => setTimeout(() => r(null), 2500)),
              ]);
            }
            if (!m && info.owner.equals(PROGRAM_ID)) {
              m = prog.coder.accounts.decode("matchAccount", info.data);
            }
          } catch {}
          return m ? { id, m, delegated, pda: pdas[i].toBase58() } : null;
        })
      );
      const rows = decoded.filter((r): r is NonNullable<typeof r> => Boolean(r));
      let myRating = 500;
      if (pubkey) {
        try {
          const prof = await (prog.account as any).playerProfile.fetchNullable(playerPda(pubkey, PROGRAM_ID));
          if (prof) myRating = Number(prof.rating);
        } catch {}
      }
      return { n, rows, myRating };
    },
  });

  const rows = q.data?.rows ?? [];
  const refetch = () => {
    qc.invalidateQueries({ queryKey: ["quick-match", me] });
    refetchDecks();
  };
  const now = Math.floor(Date.now() / 1000);

  const pA = (r: (typeof rows)[number]) => r.m.playerA?.toBase58?.() ?? String(r.m.playerA);
  const pB = (r: (typeof rows)[number]) => r.m.playerB?.toBase58?.() ?? String(r.m.playerB);
  const oppOf = (r: (typeof rows)[number]) => r.m.expectedOpponent?.toBase58?.() ?? ZERO_PUBKEY;
  const isMine = (r: (typeof rows)[number]) => pA(r) === me || pB(r) === me;

  const inPlay = rows.find((r) => [1, 2, 3, 4].includes(Number(r.m.status)) && isMine(r));
  const myOpen = rows.find(
    (r) =>
      Number(r.m.status) === 0 &&
      pA(r) === me &&
      oppOf(r) === ZERO_PUBKEY &&
      Number(r.m.createdAt.toString()) + TTL > now
  );
  const isBot = (r: (typeof rows)[number]) => (!!BOT && oppOf(r) === BOT) || (!!BOT && pB(r) === BOT);
  const myPractice = rows.find(
    (r) => Number(r.m.status) === 0 && pA(r) === me && isBot(r) && Number(r.m.createdAt.toString()) + TTL > now
  );
  const activeDeckMatch = deck && deck.activeMatch > 0n ? rows.find((r) => r.id === deck.activeMatch) : undefined;
  const botJob = practice
    ? (inPlay && isBot(inPlay) ? inPlay : myPractice ?? (practiceMatchId ? rows.find((r) => String(r.id) === practiceMatchId) : undefined))
    : undefined;

  const [botCalled, setBotCalled] = useState("");
  const [botErr, setBotErr] = useState("");
  const botInFlight = useRef("");
  const botRetries = useRef(0);
  const botRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (botRetryTimer.current) clearTimeout(botRetryTimer.current);
    };
  }, []);

  function callPracticeBot(matchId: bigint, manual = false) {
    const idStr = String(matchId);
    if (botInFlight.current === idStr) return;
    if (manual) botRetries.current = 0;
    botInFlight.current = idStr;
    setPracticeMatchId(idStr);
    setBotCalled(idStr);
    setBotErr("");
    fetch("/api/practice", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ matchId: idStr }),
    })
      .then((r) => r.json())
      .then((j) => {
        const done = !j.error && Number(j.status ?? 0) >= 5;
        if (done) {
          botRetries.current = 0;
          setBotErr("");
        } else if (botRetries.current < 4) {
          botRetries.current += 1;
          if (botRetryTimer.current) clearTimeout(botRetryTimer.current);
          botRetryTimer.current = setTimeout(() => {
            setBotCalled("");
          }, 1500);
        } else {
          setBotErr(j.error || "Practice match is still settling; tap Try Again.");
        }
        refetch();
      })
      .catch(() => {
        if (botRetries.current < 4) {
          botRetries.current += 1;
          if (botRetryTimer.current) clearTimeout(botRetryTimer.current);
          botRetryTimer.current = setTimeout(() => {
            setBotCalled("");
          }, 1500);
        } else {
          setBotErr("Could not reach the practice bot.");
        }
      })
      .finally(() => {
        if (botInFlight.current === idStr) botInFlight.current = "";
      });
  }

  useEffect(() => {
    if (!botJob || Number(botJob.m.status) >= 5 || botCalled === String(botJob.id)) return;
    callPracticeBot(botJob.id);
  }, [botJob?.id, Number(botJob?.m?.status ?? -1), botCalled]); // eslint-disable-line

  const open = rows.filter(
    (r) =>
      Number(r.m.status) === 0 &&
      pA(r) !== me &&
      (oppOf(r) === ZERO_PUBKEY || oppOf(r) === me) &&
      Number(r.m.createdAt.toString()) + TTL > now
  );

  const myDeckId: bigint | undefined = myOpen ? BigInt(myOpen.m.deckA.toString()) : deck?.id;
  const deckBusy = Boolean(deck && (deck.locked > 0n || deck.activeMatch > 0n));
  const joinable = myOpen || deckBusy
    ? open.filter((o) => !deckBusy && (!myOpen || o.id < myOpen.id || BigInt(o.m.stakeA.toString()) > 0n))
    : open;
  const [pick, setPick] = useState<bigint | null>(null);
  useEffect(() => {
    if (!inPlay && joinable.length && (pick === null || !joinable.some((o) => o.id === pick))) {
      setPick(
        (myOpen
          ? [...joinable].sort((a, b) => Number(a.id - b.id))[0]
          : [...joinable].sort((a, b) => Number(b.id - a.id))[0]
        ).id
      );
    }
  }, [joinable.map((o) => String(o.id)).join(","), Boolean(inPlay)]); // eslint-disable-line
  const target = joinable.find((o) => o.id === pick);

  const [settleCalled, setSettleCalled] = useState("");
  const [settleErr, setSettleErr] = useState("");
  const [needsFight, setNeedsFight] = useState(false);
  const [fightBusy, setFightBusy] = useState(false);

  const inPlayKey = inPlay ? `${inPlay.id}:${Number(inPlay.m.status)}:${inPlay.delegated}` : "";
  useEffect(() => {
    if (!inPlay || practice || settleCalled === inPlayKey) return;
    setSettleCalled(inPlayKey);
    setSettleErr("");
    fetch("/api/settle", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ matchId: String(inPlay.id) }),
    })
      .then((r) => r.json())
      .then((j) => {
        if (j.needsPlayerSignature) {
          setNeedsFight(true);
        } else {
          setNeedsFight(false);
          if (j.error) setSettleErr(j.error);
        }
        refetch();
      })
      .catch(() => setSettleErr("Could not reach the server."));
  }, [inPlayKey, practice]); // eslint-disable-line

  async function launchPvpInTee(matchId: bigint) {
    if (!pubkey) return;
    setFightBusy(true);
    setSettleErr("");
    try {
      await advanceMatchFlow({ matchId, me: pubkey, signMessage, sendTx });
      const info = await baseConnection().getAccountInfo(matchPda(matchId, PROGRAM_ID), "confirmed");
      if (info?.owner.equals(DELEGATION_PROGRAM_ID)) {
        await advanceMatchFlow({ matchId, me: pubkey, signMessage, sendTx });
      }
      setNeedsFight(false);
      setSettleCalled("");
      refetch();
    } catch (e) {
      setSettleErr(e instanceof Error ? e.message.split("\n")[0] : String(e));
    } finally {
      setFightBusy(false);
    }
  }

  const [watchId, setWatchId] = useState<bigint | null>(null);
  const [stage, setStage] = useState<"none" | "replay" | "result">("none");
  useEffect(() => {
    if (inPlay) setWatchId(inPlay.id);
    else if (botJob) setWatchId(botJob.id);
  }, [inPlay?.id, botJob?.id]); // eslint-disable-line
  const settled =
    watchId !== null ? rows.find((r) => r.id === watchId && Number(r.m.status) === 5) : undefined;
  useEffect(() => {
    if (settled && stage === "none") {
      refetchDecks();
      setStage("replay");
    }
  }, [settled?.id, stage]); // eslint-disable-line
  useEffect(() => {
    if (stage !== "result" || !settled) return;
    const win = settled.m.winner?.toBase58?.() ?? ZERO_PUBKEY;
    const outcome = win === ZERO_PUBKEY ? "draw" : win === me ? "won" : "lost";
    track("action", { name: practice ? "practice result" : "match result", detail: `#${settled.id} ${outcome}` });
  }, [stage]); // eslint-disable-line

  const top = (
    <header className="qm-top">
      <Link className="cm-btn qm-back" href="/">◀ MENU</Link>
      <Link className="cm-square" href="/leaderboard" aria-label="Leaderboard">🏆</Link>
    </header>
  );

  if (settled && stage === "replay") {
    return (
      <OnchainBattle
        id={settled.id}
        m={settled.m}
        me={me}
        practice={isBot(settled)}
        onDone={() => setStage("result")}
      />
    );
  }

  let body: React.ReactNode;
  if (!address) {
    body = (
      <>
        <SearchingAnim tier={tier} />
        <h2>Connect your wallet…</h2>
        <p>Sign in with a Solana wallet to battle on Solana Devnet + MagicBlock.</p>
        <button className="cm-btn cm-play qm-btn" onClick={openWalletModal}>CONNECT WALLET</button>
      </>
    );
  } else if (!ready) {
    body = (
      <>
        <SearchingAnim tier={tier} />
        <h2>Loading your decks…</h2>
        <p>Reading your wallet from Solana Devnet.</p>
      </>
    );
  } else if (!deck) {
    body = <StarterPack onDone={() => refetchDecks()} />;
  } else if (settled && stage === "result") {
    const win = settled.m.winner?.toBase58?.() ?? ZERO_PUBKEY;
    const won = win === me;
    const draw = win === ZERO_PUBKEY;
    body = (
      <>
        <h2 className={`qm-result ${won ? "win" : draw ? "draw" : "lose"}`}>
          {draw ? "DRAW" : won ? "VICTORY!" : "DEFEAT"}
        </h2>
        <p>Match #{String(settled.id)} settled onchain. Your rating is now <b>{String(q.data?.myRating ?? 500)}</b>.</p>
        <div className="qm-row">
          <Link className="cm-btn cm-collection qm-btn" href={`/match/${settled.id}`}>DETAILS</Link>
          <button
            className="cm-btn cm-play qm-btn"
            onClick={() => {
              setWatchId(null);
              setStage("none");
              setPick(null);
              setPracticeMatchId("");
              setBotCalled("");
              setBotErr("");
              botRetries.current = 0;
              refetch();
            }}
          >
            PLAY AGAIN
          </button>
        </div>
      </>
    );
  } else if (practice && botJob && Number(botJob.m.status) < 5) {
    const bStatus = Number(botJob.m.status);
    const phaseLabel =
      bStatus === 0
        ? "Bot joining challenge on Solana Devnet…"
        : bStatus === 1
          ? botJob.delegated
            ? "Sealing secrets & requesting VRF inside TEE…"
            : "Delegating match to MagicBlock PER TEE…"
          : bStatus === 2
            ? "Waiting for MagicBlock VRF randomness…"
            : bStatus === 3
              ? "Simulating battle rounds inside MagicBlock TEE…"
              : "Committing battle result & settling on Solana L1…";
    body = (
      <>
        <VsSlam myTier={deck.tier} theirTier={1} them="PRACTICE BOT" />
        <h2>{bStatus === 0 ? "The bot is joining…" : "The bot is fighting…"}</h2>
        <p>Practice match #{String(botJob.id)} is settling via MagicBlock PER TEE. The replay starts as soon as it does.</p>
        <small>{phaseLabel}</small>
        {!botErr && <div className="qm-spinner" aria-hidden />}
        {botErr && (
          <>
            <p className="err">{botErr}</p>
            <button className="cm-btn cm-play qm-btn" onClick={() => callPracticeBot(botJob.id, true)}>TRY AGAIN</button>
          </>
        )}
      </>
    );
  } else if (practice && deck.activeMatch > 0n && myOpen && myOpen.id === deck.activeMatch) {
    body = (
      <>
        <h2>Practice</h2>
        <p>Your {TIERS[deck.tier]} deck #{String(deck.id)} is waiting in open challenge #{String(myOpen.id)}. Have the practice bot join and fight it right away.</p>
        <p><small>{TIERS[deck.tier]} deck #{String(deck.id)} · challenge #{String(myOpen.id)}</small></p>
        <button className="cm-btn cm-play qm-btn" onClick={() => callPracticeBot(myOpen.id, true)}>
          START PRACTICE
        </button>
      </>
    );
  } else if (practice && deck.activeMatch > 0n && activeDeckMatch && Number(activeDeckMatch.m.status) === 0 && Number(activeDeckMatch.m.createdAt.toString()) + TTL <= now) {
    body = (
      <>
        <h2>Practice</h2>
        <p>Your {TIERS[deck.tier]} deck #{String(deck.id)} is still attached to expired challenge #{String(activeDeckMatch.id)}. Release it to start practicing.</p>
        <TxButton
          label="RELEASE EXPIRED DECK"
          fnName="expire_challenge"
          onConfirmed={refetch}
          build={() => buildExpireChallengeTx(pubkey!, activeDeckMatch.id)}
        />
      </>
    );
  } else if (practice && deck.activeMatch > 0n && (!activeDeckMatch || Number(activeDeckMatch.m.status) < 5)) {
    body = (
      <>
        <h2>Practice</h2>
        <p>Your {TIERS[deck.tier]} deck #{String(deck.id)} is active in match #{String(deck.activeMatch)}.</p>
        <Link className="cm-btn cm-play qm-btn" href="/play">GO TO MATCH #{String(deck.activeMatch)}</Link>
      </>
    );
  } else if (practice) {
    body = (
      <>
        <h2>Practice</h2>
        <p>Fight the practice bot onchain. It joins straight away, and the result counts on the leaderboard.</p>
        <p><small>{TIERS[deck.tier]} deck #{String(deck.id)}</small></p>
        <TxButton
          label="START PRACTICE"
          fnName="create_challenge"
          onConfirmed={refetch}
          build={() => buildCreateChallengeTx(pubkey!, deck.id, new PublicKey(BOT))}
        />
      </>
    );
  } else if (inPlay) {
    const vs = pA(inPlay) === me ? pB(inPlay) : pA(inPlay);
    body = (
      <>
        <VsSlam myTier={deck.tier} them={short(vs)} />
        <h2>Battle starting…</h2>
        <p>Both players are in. The battle resolves privately in MagicBlock PER TEE and the replay starts in a moment.</p>
        {(needsFight || settleErr) && (
          <>
            {settleErr && <p className="err">{settleErr}</p>}
            <button className="cm-btn cm-play qm-btn" disabled={fightBusy} onClick={() => launchPvpInTee(inPlay.id)}>
              {fightBusy ? "SIGNING…" : "FIGHT!"}
            </button>
          </>
        )}
      </>
    );
  } else if (target) {
    body = (
      <>
        <VsSlam myTier={deck.tier} theirTier={Number(target.m.tierA)} them={short(pA(target))} />
        <h2>Opponent found!</h2>
        <p>Join their battle with your {TIERS[deck.tier]} deck #{String(myDeckId)}.</p>
        <TxButton
          label="JOIN BATTLE"
          fnName="accept_challenge"
          onConfirmed={refetch}
          build={() => buildAcceptChallengeTx(pubkey!, target.id, myDeckId!)}
        />
      </>
    );
  } else if (myOpen) {
    const left = Math.max(0, Number(myOpen.m.createdAt.toString()) + TTL - now);
    body = (
      <>
        <SearchingAnim tier={deck.tier} />
        <h2>Searching for an opponent…</h2>
        <p>Your challenge #{String(myOpen.id)} is open. The next player who taps Battle joins it. Keep this screen open.</p>
        <small>It closes by itself in {Math.ceil(left / 60)} min if nobody joins.</small>
      </>
    );
  } else {
    body = (
      <>
        <h2>Ready to battle</h2>
        <p>Nobody is waiting right now. Open a challenge and the next player who taps Battle is matched with you.</p>
        <p><small>{TIERS[deck.tier]} deck #{String(deck.id)} · stake comes from your yield escrow, or the match is Rank-only.</small></p>
        <TxButton
          label="FIND OPPONENT"
          fnName="create_challenge"
          onConfirmed={refetch}
          build={() => buildCreateChallengeTx(pubkey!, deck.id, PublicKey.default)}
        />
      </>
    );
  }

  return (
    <div className="qm-screen">
      {top}
      <section className="qm-card">{body}</section>
      <p className="qm-foot">{practice ? "Practice" : "Online"} · Solana Devnet · rating {String(q.data?.myRating ?? "…")}</p>
    </div>
  );
}

export default function PlayPage() {
  return <Suspense><QuickMatch /></Suspense>;
}

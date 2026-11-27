"use client";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PublicKey } from "@solana/web3.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Trophy } from "lucide-react";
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
          setBotErr(j.error || "Practice match is still settling. Tap Try again.");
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
          setBotErr("Could not reach the practice bot. Check your connection and try again.");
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
      .catch(() => setSettleErr("Could not reach the settlement server. Retry below."));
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
      <Link className="qm-back" href="/">
        <ArrowLeft size={16} aria-hidden="true" /> Back to arena
      </Link>
      <Link className="qm-back" href="/leaderboard">
        <Trophy size={16} aria-hidden="true" /> Leaderboard
      </Link>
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
        <p>Sign in with a Solana wallet to battle on Solana Devnet and MagicBlock.</p>
        <button type="button" className="qm-btn" onClick={openWalletModal}>
          Connect wallet
        </button>
      </>
    );
  } else if (!ready) {
    body = (
      <>
        <SearchingAnim tier={tier} />
        <h2>Loading your decks…</h2>
        <p>Reading your decks from Solana Devnet.</p>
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
          {draw ? "Draw" : won ? "Victory" : "Defeat"}
        </h2>
        <p className="tabular">
          Match #{String(settled.id)} settled onchain. Your rating is now <b>{String(q.data?.myRating ?? 500)}</b>.
        </p>
        <div className="qm-row">
          <Link className="qm-btn secondary" href={`/match/${settled.id}`}>
            Match details
          </Link>
          <button
            type="button"
            className="qm-btn"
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
            Play again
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
            ? "Sealing secrets and requesting VRF inside TEE…"
            : "Delegating match to MagicBlock PER TEE…"
          : bStatus === 2
            ? "Waiting for MagicBlock VRF randomness…"
            : bStatus === 3
              ? "Simulating battle rounds inside MagicBlock TEE…"
              : "Committing battle result and settling on Solana L1…";
    body = (
      <>
        <VsSlam myTier={deck.tier} theirTier={1} them="Practice bot" />
        <h2>{bStatus === 0 ? "Bot joining match…" : "Bot battle resolving…"}</h2>
        <p>Practice match #{String(botJob.id)} is settling via MagicBlock PER TEE. Replay starts automatically.</p>
        <small aria-live="polite">{phaseLabel}</small>
        {!botErr && <div className="qm-spinner" aria-hidden="true" />}
        {botErr && (
          <>
            <p className="err" aria-live="polite">
              {botErr}
            </p>
            <button type="button" className="qm-btn" onClick={() => callPracticeBot(botJob.id, true)}>
              Try again
            </button>
          </>
        )}
      </>
    );
  } else if (practice && deck.activeMatch > 0n && myOpen && myOpen.id === deck.activeMatch) {
    body = (
      <>
        <h2>Practice</h2>
        <p>
          Your {TIERS[deck.tier]} deck #{String(deck.id)} is waiting in open challenge #{String(myOpen.id)}. Launch the practice bot to resolve it now.
        </p>
        <p>
          <small className="tabular">
            {TIERS[deck.tier]} deck #{String(deck.id)} · challenge #{String(myOpen.id)}
          </small>
        </p>
        <button type="button" className="qm-btn" onClick={() => callPracticeBot(myOpen.id, true)}>
          Start practice
        </button>
      </>
    );
  } else if (
    practice &&
    deck.activeMatch > 0n &&
    activeDeckMatch &&
    Number(activeDeckMatch.m.status) === 0 &&
    Number(activeDeckMatch.m.createdAt.toString()) + TTL <= now
  ) {
    body = (
      <>
        <h2>Practice</h2>
        <p>
          Your {TIERS[deck.tier]} deck #{String(deck.id)} is attached to expired challenge #{String(activeDeckMatch.id)}. Release it to practice again.
        </p>
        <TxButton
          label="Release expired deck"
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
        <p>
          Your {TIERS[deck.tier]} deck #{String(deck.id)} is active in match #{String(deck.activeMatch)}.
        </p>
        <Link className="qm-btn" href="/play">
          Go to match #{String(deck.activeMatch)}
        </Link>
      </>
    );
  } else if (practice) {
    body = (
      <>
        <h2>Practice</h2>
        <p>Challenge the practice bot onchain. It joins automatically and the settled match updates your Elo rating.</p>
        <p>
          <small className="tabular">
            {TIERS[deck.tier]} deck #{String(deck.id)}
          </small>
        </p>
        <TxButton
          label="Start practice"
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
        <p>Both players are locked in. The battle resolves privately in MagicBlock PER TEE before replay begins.</p>
        {(needsFight || settleErr) && (
          <>
            {settleErr && (
              <p className="err" aria-live="polite">
                {settleErr}
              </p>
            )}
            <button type="button" className="qm-btn" disabled={fightBusy} onClick={() => launchPvpInTee(inPlay.id)}>
              {fightBusy ? "Signing…" : "Sign to fight"}
            </button>
          </>
        )}
      </>
    );
  } else if (target) {
    body = (
      <>
        <VsSlam myTier={deck.tier} theirTier={Number(target.m.tierA)} them={short(pA(target))} />
        <h2>Opponent found</h2>
        <p>
          Accept their challenge with your {TIERS[deck.tier]} deck #{String(myDeckId)}.
        </p>
        <TxButton
          label="Join battle"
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
        <p>Challenge #{String(myOpen.id)} is open. The next player looking for a match joins automatically.</p>
        <small className="tabular">Expires in {Math.ceil(left / 60)} min if unmatched.</small>
      </>
    );
  } else {
    body = (
      <>
        <h2>Ready to battle</h2>
        <p>No open challenge right now. Create one and the next rival entering the lobby joins automatically.</p>
        <p>
          <small className="tabular">
            {TIERS[deck.tier]} deck #{String(deck.id)} · stake comes from yield escrow, or plays rank-only.
          </small>
        </p>
        <TxButton
          label="Find opponent"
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
      <p className="qm-foot">
        {practice ? "Practice" : "Online"} · Solana Devnet · Rating {String(q.data?.myRating ?? "…")}
      </p>
    </div>
  );
}

export default function PlayPage() {
  return (
    <Suspense>
      <QuickMatch />
    </Suspense>
  );
}

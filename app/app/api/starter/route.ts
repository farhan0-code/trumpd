import { NextResponse } from "next/server";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { AIRDROP_LAMPORTS, airdropDecision, parseAirdropRequest } from "@/lib/airdrop";
import { baseConn, botKeypair, sendAndPollTx, withBot } from "@/lib/bot";

// Devnet SOL starter: 1 SOL once per wallet per day. The server wallet is used first so
// onboarding still works when the public RPC faucet is rate-limited.
const served = new Map<string, number>();
const inFlight = new Set<string>();

export async function POST(req: Request) {
  const parsed = parseAirdropRequest(await req.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const address = parsed.address;
  const pk = new PublicKey(address);

  if (inFlight.has(address)) {
    return NextResponse.json({ funded: false, reason: "pending" }, { status: 202 });
  }

  const conn = baseConn();
  const now = Date.now();
  const balance = await conn.getBalance(pk, "confirmed");
  const decision = airdropDecision({ balance, lastSentAt: served.get(address), now });
  if (!decision.funded) {
    return NextResponse.json(
      {
        funded: false,
        reason: decision.reason,
        retryAfterMs: decision.retryAfterMs,
        balance,
      },
      { status: decision.reason === "cooldown" ? 429 : 200 }
    );
  }

  inFlight.add(address);
  try {
    const dripper = botKeypair();
    if (dripper) {
      const botBal = await conn.getBalance(dripper.publicKey, "confirmed");
      if (botBal > AIRDROP_LAMPORTS + 5_000_000) {
        const sig = await withBot(() =>
          sendAndPollTx(
            conn,
            dripper,
            new Transaction().add(
              SystemProgram.transfer({
                fromPubkey: dripper.publicKey,
                toPubkey: pk,
                lamports: AIRDROP_LAMPORTS,
              })
            )
          )
        );
        served.set(address, Date.now());
        return NextResponse.json({ funded: true, amount: 1, sig, source: "treasury" });
      }
    }

    const signature = await conn.requestAirdrop(pk, AIRDROP_LAMPORTS);
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const status = (await conn.getSignatureStatuses([signature])).value[0];
      if (status?.err) throw new Error("The Devnet faucet rejected the airdrop.");
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") break;
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    served.set(address, Date.now());
    return NextResponse.json({ funded: true, amount: 1, sig: signature, source: "rpc" });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message.split("\n")[0] : "Airdrop failed. Try again." },
      { status: 502 }
    );
  } finally {
    inFlight.delete(address);
  }
}

export async function GET() {
  return NextResponse.json({ amountSol: AIRDROP_LAMPORTS / LAMPORTS_PER_SOL, cooldownHours: 24 });
}

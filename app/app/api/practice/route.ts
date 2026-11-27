import { NextResponse } from "next/server";
import { botKeypair, resolveMatchQueued } from "@/lib/bot";

// Practice on Solana Devnet + MagicBlock TEE: a player opens a challenge aimed at the practice bot, and the bot joins
// with its own deck, delegates to PER TEE, requests VRF, executes the crank, undelegates, and settles on L1.
export async function POST(req: Request) {
  const bot = botKeypair();
  if (!bot) return NextResponse.json({ error: "Practice bot wallet (~/.config/solana/id.json) is not available." }, { status: 503 });
  const { matchId } = (await req.json().catch(() => ({}))) as { matchId?: string };
  if (!matchId || !/^\d+$/.test(matchId)) return NextResponse.json({ error: "Invalid match." }, { status: 400 });
  const id = BigInt(matchId);

  try {
    const res = await resolveMatchQueued(id, bot, { acceptIfOpen: true });
    return NextResponse.json({ ok: true, status: res.status });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.split("\n")[0] : "Practice bot failed" }, { status: 500 });
  }
}

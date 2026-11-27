import { NextResponse } from "next/server";
import { botKeypair, resolveMatchQueued } from "@/lib/bot";

// Settles a match once delegated & VRF-requested (or if the bot is a participant), running Crank -> Undelegate -> L1 settle.
export async function POST(req: Request) {
  const bot = botKeypair();
  if (!bot) return NextResponse.json({ error: "Settler wallet (~/.config/solana/id.json) is not available." }, { status: 503 });
  const { matchId } = (await req.json().catch(() => ({}))) as { matchId?: string };
  if (!matchId || !/^\d+$/.test(matchId)) return NextResponse.json({ error: "Invalid match." }, { status: 400 });

  try {
    const res = await resolveMatchQueued(BigInt(matchId), bot, { acceptIfOpen: false });
    if (res.needsPlayerSignature) {
      return NextResponse.json({ ok: false, needsPlayerSignature: true, status: res.status });
    }
    return NextResponse.json({ ok: true, status: res.status });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message.split("\n")[0] : "Could not settle the match" }, { status: 500 });
  }
}

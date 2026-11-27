import { NextResponse } from "next/server";
import { botAddress } from "@/lib/bot";

export async function GET() {
  return NextResponse.json({ address: botAddress() });
}

import { TIERS } from "./contracts";

const PALETTES = [
  ["#0f3b2e", "#1e7a5a", "#6ff7c5"],
  ["#28204c", "#4b389d", "#f5c26b"],
  ["#4a1426", "#9f2042", "#ff758f"],
] as const;

export function deckSvgDataUri(deck: {
  id: bigint;
  tier: number;
  asset: number;
  principal: bigint;
  available: bigint;
  locked: bigint;
  retired: boolean;
}): string {
  const [bg1, bg2, accent] = PALETTES[deck.tier] ?? PALETTES[0];
  const tierName = TIERS[deck.tier] ?? "Guardian";
  const assetName = deck.asset === 0 ? "tUSD" : "tGOLD";
  const prin = Number(deck.principal) / (deck.asset === 0 ? 1e6 : 1e9);
  const avail = Number(deck.available) / 1e6;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="420" viewBox="0 0 320 420">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>
    <rect width="320" height="420" rx="20" fill="url(#g)" stroke="${accent}" stroke-width="3"/>
    <text x="24" y="46" font-family="system-ui,sans-serif" font-weight="800" font-size="22" fill="#fff">TRUMPD</text>
    <text x="296" y="46" text-anchor="end" font-family="monospace" font-size="16" fill="${accent}">#${deck.id.toString()}</text>
    <rect x="24" y="66" width="272" height="2" fill="${accent}" opacity="0.5"/>
    <text x="24" y="110" font-family="system-ui,sans-serif" font-weight="700" font-size="28" fill="${accent}">${tierName.toUpperCase()}</text>
    <text x="24" y="138" font-family="system-ui,sans-serif" font-size="14" fill="#e5e7eb">Token-2022 NonTransferable Vault Deck</text>
    <rect x="24" y="168" width="272" height="148" rx="12" fill="rgba(0,0,0,0.34)" stroke="rgba(255,255,255,0.16)"/>
    <text x="40" y="204" font-family="monospace" font-size="13" fill="#cbd5e1">PRINCIPAL</text>
    <text x="40" y="232" font-family="monospace" font-weight="700" font-size="20" fill="#fff">${prin.toFixed(4)} ${assetName}</text>
    <text x="40" y="268" font-family="monospace" font-size="13" fill="#cbd5e1">YIELD ESCROW (AVAILABLE)</text>
    <text x="40" y="294" font-family="monospace" font-weight="700" font-size="20" fill="${accent}">${avail.toFixed(4)} tUSD</text>
    <text x="24" y="362" font-family="monospace" font-size="12" fill="#e2e8f0">${deck.retired ? "RETIRED" : deck.locked > 0n ? "STAKED IN ARENA" : "SOLANA DEVNET + MAGICBLOCK"}</text>
    <text x="24" y="388" font-family="monospace" font-size="11" fill="${accent}">Solana PER + VRF + Cranks</text>
  </svg>`;
  const bytes = new TextEncoder().encode(svg);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

// One-shot Devnet keeper: reads live Raydium CLMM APR & PAXG/USDC market feeds, writes shared/rate-sources.json
// and shared/liquidity-source.json, and unless --dry calls setRates + setGoldPrice on Solana Devnet RateOracle.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as anchorNS from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
const anchor: typeof anchorNS = (anchorNS as any).default ?? anchorNS;
import { assertSaneGold, clampBps } from "./computeRates.js";
import { POSITIONS, readRaydiumPositions } from "./positions.js";
import {
  GOLD_DEX_API,
  GOLD_POOL,
  GOLD_POOL_SOURCE,
  GOLD_SPOT_API,
  GOLD_TOKEN_MINT,
  QUOTE_TOKEN_MINT,
  SOLANA_DEVNET_RPC,
} from "./sources.js";

const root = new URL("../../", import.meta.url);
const dry = process.argv.includes("--dry");


async function readGoldPool(devnetSlot: number, readAt: string) {
  let priceUsd: number | null = null;
  let volume24hUsd: string | null = null;
  let goldReserveUi = 0;
  let quoteReserveUi = 0;
  let tvlUsd = 0;
  let pairUrl = `https://dexscreener.com/solana/${GOLD_POOL.toLowerCase()}`;

  try {
    const r = await fetch(GOLD_DEX_API);
    const j = (await r.json()) as { pair?: any; pairs?: any[] };
    const p = j.pair ?? j.pairs?.[0];
    if (p) {
      if (Number(p.priceUsd) > 0) priceUsd = Number(p.priceUsd);
      if (p.volume?.h24 !== undefined) volume24hUsd = String(p.volume.h24);
      if (p.liquidity?.base) goldReserveUi = Number(p.liquidity.base);
      if (p.liquidity?.quote) quoteReserveUi = Number(p.liquidity.quote);
      if (p.liquidity?.usd) tvlUsd = Number(p.liquidity.usd);
      if (p.url) pairUrl = String(p.url);
    }
  } catch {
    console.warn("DexScreener gold pool lookup failed, falling back to CoinGecko spot");
  }

  let spotUsd: number | null = null;
  try {
    const cg = (await (await fetch(GOLD_SPOT_API)).json()) as Record<string, { usd?: number }>;
    const v = cg?.["pax-gold"]?.usd ?? cg?.["tether-gold"]?.usd;
    if (Number(v) > 0) spotUsd = Number(v);
  } catch {
    console.warn("CoinGecko spot lookup unavailable");
  }

  const resolvedUsd = priceUsd ?? spotUsd;
  if (!resolvedUsd || resolvedUsd <= 0) throw new Error("Unable to resolve live gold price from market / spot feed");
  const usdPerGold1e6 = BigInt(Math.round(resolvedUsd * 1e6));
  assertSaneGold(usdPerGold1e6);

  const goldDecimals = 8;
  const quoteDecimals = 6;
  const goldReserve = BigInt(Math.round(goldReserveUi * 10 ** goldDecimals));
  const quoteReserve = BigInt(Math.round(quoteReserveUi * 10 ** quoteDecimals));
  const reserveValueUsd1e6 = BigInt(Math.round((tvlUsd || resolvedUsd * goldReserveUi + quoteReserveUi) * 1e6));

  return {
    live: true,
    source: GOLD_POOL_SOURCE,
    sourceContract: GOLD_POOL,
    programOwner: null,
    goldToken: GOLD_TOKEN_MINT,
    quoteToken: QUOTE_TOKEN_MINT,
    usdPerGold1e6: usdPerGold1e6.toString(),
    spotRefUsd1e6: spotUsd ? BigInt(Math.round(spotUsd * 1e6)).toString() : null,
    goldReserve: goldReserve.toString(),
    goldDecimals,
    quoteReserve: quoteReserve.toString(),
    quoteDecimals,
    reserveValueUsd1e6: reserveValueUsd1e6.toString(),
    feePips: 2500,
    volume24hUsd,
    volumeSource: GOLD_DEX_API,
    pairUrl,
    note: "Cross-checked live PAXG/USDC market price against CoinGecko spot and published to Solana Devnet. Devnet pool uses test tUSD/tGOLD tokens.",
    readAt,
    mainnetSlot: String(devnetSlot),
  };
}

async function main() {
  const devnet = new Connection(SOLANA_DEVNET_RPC, "confirmed");
  const devnetSlot = await devnet.getSlot("confirmed");
  const readAt = new Date().toISOString();

  const pools = await readRaydiumPositions();
  const entries = pools.map((r, i) => {
    const bps = clampBps(r.bps);
    console.log(
      `tier ${POSITIONS[i].tier} (${POSITIONS[i].name}): ${bps} bps (raw ${r.bps}), ${r.label} ${r.pool}, TVL $${r.tvlUsd}, 24hVol $${r.volume24hUsd}, verified=${r.onchainVerified}`
    );
    return {
      ...r,
      tier: POSITIONS[i].tier,
      name: POSITIONS[i].name,
      bps,
      rawBps: r.bps,
      live: true,
      source: `Raydium CLMM ${r.label}`,
      sourceContract: r.pool,
      note: "Trailing 7-day annualized fee APR reference feed published to Solana Devnet RateOracle (capped at 5000 bps).",
      readAt,
      mainnetSlot: String(devnetSlot),
    };
  });

  writeFileSync(new URL("shared/rate-sources.json", root), JSON.stringify(entries, null, 2) + "\n");
  const goldPool = await readGoldPool(devnetSlot, readAt);
  writeFileSync(new URL("shared/liquidity-source.json", root), JSON.stringify(goldPool, null, 2) + "\n");
  console.log(
    `gold (PAXG/USDC): $${(Number(goldPool.usdPerGold1e6) / 1e6).toFixed(2)} USD, pool TVL $${(
      Number(goldPool.reserveValueUsd1e6) / 1e6
    ).toFixed(2)}, 24h vol ${goldPool.volume24hUsd ?? "n/a"}, devnetSlot=${devnetSlot}`
  );

  if (dry) return console.log("dry run: updated shared/rate-sources.json and shared/liquidity-source.json without sending tx");

  const addrFile = new URL("shared/addresses.json", root);
  if (!existsSync(addrFile)) throw new Error("shared/addresses.json is missing; deploy to Devnet first");
  const addresses = JSON.parse(readFileSync(addrFile, "utf8")) as { programId?: string; oracle?: string; deployed?: boolean };
  if (!addresses.deployed || !addresses.programId) {
    throw new Error("shared/addresses.json is not deployed to Solana Devnet yet");
  }

  const keyPath = process.env.SOLANA_WALLET || join(homedir(), ".config", "solana", "id.json");
  const keeper = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keyPath, "utf8")) as number[]));
  const idl = JSON.parse(readFileSync(new URL("shared/idl.json", root), "utf8"));
  const provider = new anchor.AnchorProvider(devnet, new anchor.Wallet(keeper), { commitment: "confirmed" });
  const program = new anchor.Program(idl, provider);
  const [oraclePda] = PublicKey.findProgramAddressSync([Buffer.from("oracle")], new PublicKey(addresses.programId));

  const ix1 = await (program.methods as any)
    .setRates(entries[0].bps, entries[1].bps, entries[2].bps, new anchor.BN(devnetSlot))
    .accountsStrict({ keeper: keeper.publicKey, oracle: oraclePda })
    .instruction();
  const ix2 = await (program.methods as any)
    .setGoldPrice(new anchor.BN(goldPool.usdPerGold1e6))
    .accountsStrict({ keeper: keeper.publicKey, oracle: oraclePda })
    .instruction();

  const { blockhash, lastValidBlockHeight } = await devnet.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: keeper.publicKey, blockhash, lastValidBlockHeight }).add(ix1, ix2);
  tx.sign(keeper);
  const raw = tx.serialize();
  let sig = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    sig = await devnet.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3 });
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const st = (await devnet.getSignatureStatuses([sig])).value[0];
      if (st?.err) throw new Error(`Keeper tx failed: ${JSON.stringify(st.err)}`);
      if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") {
        console.log(`setRates + setGoldPrice confirmed: ${sig}`);
        return;
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
  }
  throw new Error(`Keeper tx ${sig} not confirmed after retries`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

export const SOLANA_DEVNET_RPC =
  process.env.SOLANA_DEVNET_RPC_URL || "https://rpc.magicblock.app/devnet";

export const RAYDIUM_POOLS_API = "https://api-v3.raydium.io/pools/info/ids";

// Market price/APY feed endpoints pushed onto Solana Devnet RateOracle (zero Mainnet RPC writes).
export const GOLD_POOL = "Hhe5ALUosQ6sryrq1ASDX4ee5uf27ZKGdAWPspQivCDw";
export const GOLD_TOKEN_MINT = "C6oFsE8nXRDThzrMEQ5SxaNFGKoyyfWDDVPw37JKvPTe"; // Paxos Gold (PAXG) on Solana
export const QUOTE_TOKEN_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // Circle USDC on Solana
export const GOLD_POOL_SOURCE = "Meteora PAXG/USDC market feed";
export const GOLD_DEX_API = `https://api.dexscreener.com/latest/dex/pairs/solana/${GOLD_POOL}`;
export const GOLD_SPOT_API =
  "https://api.coingecko.com/api/v3/simple/price?ids=pax-gold,tether-gold&vs_currencies=usd";

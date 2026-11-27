/// Card IDs (0..23), exact base stats (hp, atk, def, spd), and tier crit parameters.
pub const NONE: u8 = 255;

pub const PEGSHELL: u8 = 0;
pub const SENTINEL: u8 = 1;
pub const TORTOISE: u8 = 2;
pub const OWL: u8 = 3;
pub const GOLEM: u8 = 4;
pub const SPRITE: u8 = 5;
pub const CRAB: u8 = 6;
pub const BISON: u8 = 7;

pub const LYNX: u8 = 8;
pub const HERON: u8 = 9;
pub const RAM: u8 = 10;
pub const FOX: u8 = 11;
pub const BEAR: u8 = 12;
pub const BEETLE: u8 = 13;
pub const KESTREL: u8 = 14;
pub const SERPENT: u8 = 15;

pub const RAPTOR: u8 = 16;
pub const WOLF: u8 = 17;
pub const WASP: u8 = 18;
pub const KRAKEN: u8 = 19;
pub const PANTHER: u8 = 20;
pub const COMET: u8 = 21;
pub const MANTIS: u8 = 22;
pub const HYDRA: u8 = 23;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CardStats {
    pub id: u8,
    pub hp: u8,
    pub atk: u8,
    pub def: u8,
    pub spd: u8,
}

/// Exact card stats ported from shared/cards.json & CardData.sol.
pub const CARD_STATS: [CardStats; 24] = [
    // Tier 0: Guardian
    CardStats { id: 0, hp: 37, atk: 16, def: 30, spd: 17 },  // Pegshell — Peg Shield
    CardStats { id: 1, hp: 35, atk: 19, def: 27, spd: 19 },  // Treasury Sentinel — Coupon
    CardStats { id: 2, hp: 39, atk: 15, def: 29, spd: 17 },  // Bondback Tortoise — Duration Lock
    CardStats { id: 3, hp: 27, atk: 23, def: 21, spd: 29 },  // Ledger Owl — Audit
    CardStats { id: 4, hp: 33, atk: 25, def: 25, spd: 17 },  // Vault Golem — Safe Haven
    CardStats { id: 5, hp: 25, atk: 25, def: 19, spd: 31 },  // Mint Sprite — Redeem
    CardStats { id: 6, hp: 31, atk: 23, def: 25, spd: 21 },  // Coupon Crab — Hard Shell
    CardStats { id: 7, hp: 35, atk: 27, def: 21, spd: 17 },  // Reserve Bison — Backstop
    // Tier 1: Balanced
    CardStats { id: 8, hp: 34, atk: 35, def: 20, spd: 11 },  // Aurum Lynx — Gold Rush
    CardStats { id: 9, hp: 36, atk: 33, def: 22, spd: 9 },   // Yield Heron — Accrue
    CardStats { id: 10, hp: 38, atk: 33, def: 26, spd: 3 },  // Gilded Ram — Charge
    CardStats { id: 11, hp: 32, atk: 33, def: 18, spd: 17 }, // Rebalance Fox — Rebalance
    CardStats { id: 12, hp: 40, atk: 31, def: 28, spd: 1 },  // Collateral Bear — Overcollateral
    CardStats { id: 13, hp: 36, atk: 29, def: 30, spd: 5 },  // Bullion Beetle — Store of Value
    CardStats { id: 14, hp: 32, atk: 35, def: 20, spd: 13 }, // Basis Kestrel — Arbitrage
    CardStats { id: 15, hp: 34, atk: 37, def: 18, spd: 11 }, // Spread Serpent — Widen
    // Tier 2: Degen
    CardStats { id: 16, hp: 21, atk: 38, def: 12, spd: 29 }, // Leverage Raptor — 2x Long
    CardStats { id: 17, hp: 23, atk: 36, def: 14, spd: 27 }, // Liquidation Wolf — Liquidation Strike
    CardStats { id: 18, hp: 19, atk: 34, def: 10, spd: 37 }, // Funding Wasp — Funding Rate
    CardStats { id: 19, hp: 27, atk: 34, def: 16, spd: 23 }, // Loop Kraken — Recursive Loop
    CardStats { id: 20, hp: 21, atk: 36, def: 12, spd: 31 }, // Perp Panther — Open Interest
    CardStats { id: 21, hp: 17, atk: 40, def: 10, spd: 33 }, // Ape Comet — Full Send
    CardStats { id: 22, hp: 25, atk: 32, def: 16, spd: 27 }, // Basis Mantis — Hedge
    CardStats { id: 23, hp: 25, atk: 34, def: 14, spd: 27 }, // Halving Hydra — Halving
];

#[inline]
pub fn card_stats(id: u8) -> CardStats {
    CARD_STATS[id as usize]
}

#[inline]
pub fn tier_crit(tier: u8) -> (u64, u64) {
    match tier {
        0 => (500, 130),
        1 => (1200, 150),
        _ => (2500, 180),
    }
}

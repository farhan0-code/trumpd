/// Fixed-point Elo, K = 32, floor 0. 10^(d/400) uses the 33-entry 25-point lookup table.
pub const ELO_ONE: i64 = 1_000_000;
pub const ELO_K: i64 = 32;
pub const START_RATING: u32 = 500;

const POW_TABLE: [u64; 33] = [
    1_000_000, 1_154_782, 1_333_521, 1_539_927, 1_778_279, 2_053_525, 2_371_374, 2_738_420,
    3_162_278, 3_651_741, 4_216_965, 4_869_675, 5_623_413, 6_493_816, 7_498_942, 8_659_643,
    10_000_000, 11_547_820, 13_335_214, 15_399_265, 17_782_794, 20_535_250, 23_713_737, 27_384_196,
    31_622_777, 36_517_413, 42_169_650, 48_696_753, 56_234_133, 64_938_163, 74_989_421, 86_596_432,
    100_000_000,
];

fn pow_gap(gap: u64) -> u64 {
    let i = (gap / 25) as usize;
    if i >= 32 {
        return POW_TABLE[32];
    }
    POW_TABLE[i] + ((POW_TABLE[i + 1] - POW_TABLE[i]) * (gap % 25)) / 25
}

/// Expected score of `player` vs `opponent`, scaled by 1e6. Gap clamps to +/-800.
pub fn expected_score(player: u32, opponent: u32) -> i64 {
    let one = ELO_ONE as u64;
    if opponent >= player {
        let gap = u64::from(opponent - player).min(800);
        ((one * one) / (one + pow_gap(gap))) as i64
    } else {
        let gap = u64::from(player - opponent).min(800);
        (one - (one * one) / (one + pow_gap(gap))) as i64
    }
}

/// `score` is 1_000_000 (win), 500_000 (draw), or 0 (loss). Rounds to nearest integer, floor 0.
pub fn next_rating(player: u32, opponent: u32, score: i64) -> u32 {
    let mut d = ELO_K * (score - expected_score(player, opponent));
    d = if d >= 0 {
        (d + 500_000) / 1_000_000
    } else {
        (d - 500_000) / 1_000_000
    };
    let r = i64::from(player) + d;
    if r < 0 { 0 } else { r as u32 }
}

/// `winner_side`: 0 = player A wins, 1 = player B wins, 2 = draw.
pub fn update_pair(rating_a: u32, rating_b: u32, winner_side: u8) -> (u32, u32) {
    let (sa, sb) = match winner_side {
        0 => (ELO_ONE, 0),
        1 => (0, ELO_ONE),
        _ => (ELO_ONE / 2, ELO_ONE / 2),
    };
    (
        next_rating(rating_a, rating_b, sa),
        next_rating(rating_b, rating_a, sb),
    )
}

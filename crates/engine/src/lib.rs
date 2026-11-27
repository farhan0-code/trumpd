pub mod battle;
pub mod cards;
pub mod elo;
#[cfg(feature = "wasm")]
pub mod wasm;

pub use battle::{base_damage, simulate, simulate_with_log, Action, BattleState, CardState, SideState, SimOutcome};
pub use cards::{card_stats, tier_crit, CardStats, CARD_STATS, NONE};
pub use elo::{expected_score, next_rating, update_pair, START_RATING};

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    fn seed_n(n: u64) -> [u8; 32] {
        Sha256::digest(n.to_le_bytes()).into()
    }

    #[test]
    fn stats_match_catalog() {
        assert_eq!(CARD_STATS.len(), 24);
        assert_eq!(card_stats(0), CardStats { id: 0, hp: 37, atk: 16, def: 30, spd: 17 });
        assert_eq!(card_stats(12), CardStats { id: 12, hp: 40, atk: 31, def: 28, spd: 1 });
        assert_eq!(card_stats(23), CardStats { id: 23, hp: 25, atk: 34, def: 14, spd: 27 });
    }

    #[test]
    fn base_damage_matches_spec() {
        assert_eq!(base_damage(30, 25), (30 * 1000) / 75);
        assert_eq!(base_damage(16, 30), 200);
        assert_eq!(base_damage(40, 10), (40 * 1000) / 60);
    }

    #[test]
    fn deterministic_simulate_matches_step_round() {
        for seed_idx in 0..30u64 {
            let s = seed_n(seed_idx);
            let tier_a = (seed_idx % 3) as u8;
            let tier_b = ((seed_idx + 1) % 3) as u8;
            let full = simulate(s, tier_a, tier_b);
            let (with_log_out, log) = simulate_with_log(s, tier_a, tier_b);
            assert_eq!(full, with_log_out);
            assert!(!log.is_empty());

            // Step-by-step cranking must produce bit-identical outcome & action log
            let mut st = BattleState::new(s, tier_a, tier_b);
            let mut step_log = Vec::new();
            while !st.step_round(Some(&mut step_log)) {}
            assert_eq!(st.outcome(), full);
            assert_eq!(step_log, log);
        }
    }

    #[test]
    fn mirror_matches_fair_across_sample() {
        for tier in 0..3u8 {
            let mut a_wins = 0u32;
            let mut b_wins = 0u32;
            for i in 0..200u64 {
                let res = simulate(seed_n(1000 * u64::from(tier) + i), tier, tier);
                if res.winner_side == 0 {
                    a_wins += 1;
                } else if res.winner_side == 1 {
                    b_wins += 1;
                }
            }
            // Mirror matches should remain balanced (within reasonable variance around 100/100)
            assert!(a_wins > 60 && b_wins > 60, "tier {tier} skewed: {a_wins} vs {b_wins}");
        }
    }

    #[test]
    fn triangle_balance_1000_matches() {
        let mut wins = [[0u32; 3]; 3];
        for ta in 0..3u8 {
            for tb in 0..3u8 {
                for i in 0..200u64 {
                    let seed = seed_n((u64::from(ta) * 10_000) + (u64::from(tb) * 1_000) + i);
                    let res = simulate(seed, ta, tb);
                    if res.winner_side == 0 {
                        wins[ta as usize][tb as usize] += 1;
                    }
                }
            }
        }
        // Every tier pair can win matches across 200 seeds (no degenerate 0% or 100% tier lock)
        for ta in 0..3 {
            for tb in 0..3 {
                assert!(
                    wins[ta][tb] > 20 && wins[ta][tb] < 180,
                    "tier {ta} vs {tb} skewed: {}/200",
                    wins[ta][tb]
                );
            }
        }
    }

    #[test]
    fn elo_matches_solidity() {
        assert_eq!(expected_score(500, 500), 500_000);
        assert_eq!(next_rating(500, 500, 1_000_000), 516);
        assert_eq!(next_rating(500, 500, 0), 484);
        assert_eq!(next_rating(500, 500, 500_000), 500);
        // Floor 0 check
        assert_eq!(next_rating(0, 500, 0), 0);
        // Clamp +/-800
        assert_eq!(expected_score(0, 1200), expected_score(0, 800));
    }
}

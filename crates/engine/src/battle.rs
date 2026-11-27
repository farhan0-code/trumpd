#[cfg(not(all(feature = "anchor", target_os = "solana")))]
use sha2::{Digest, Sha256};

use crate::cards::{
    card_stats, tier_crit, BEAR, BEETLE, BISON, COMET, CRAB, FOX, GOLEM, HERON, HYDRA, KESTREL,
    KRAKEN, LYNX, MANTIS, NONE, OWL, PANTHER, PEGSHELL, RAM, RAPTOR, SENTINEL, SERPENT, SPRITE,
    TORTOISE, WASP, WOLF,
};

#[cfg_attr(feature = "anchor", derive(anchor_lang::AnchorSerialize, anchor_lang::AnchorDeserialize, anchor_lang::InitSpace))]
#[cfg_attr(feature = "borsh", derive(borsh::BorshSerialize, borsh::BorshDeserialize))]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CardState {
    pub id: u8,
    pub hp: u16,
    pub max_hp: u16,
    pub atk: u8,
    pub def: u8,
    pub spd: u8,
    pub atk_bonus: u8,
    pub def_bps: u16,
    pub crit_bonus: u16,
    pub widen: u8,
    pub halved: u8,
    pub shield_used: u8,
    pub used: u8,
}

#[cfg_attr(feature = "anchor", derive(anchor_lang::AnchorSerialize, anchor_lang::AnchorDeserialize, anchor_lang::InitSpace))]
#[cfg_attr(feature = "borsh", derive(borsh::BorshSerialize, borsh::BorshDeserialize))]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SideState {
    pub cards: [CardState; 8],
    pub active: [u8; 3],
    pub bench: [u8; 5],
    pub tier: u8,
}

#[cfg_attr(feature = "anchor", derive(anchor_lang::AnchorSerialize, anchor_lang::AnchorDeserialize, anchor_lang::InitSpace))]
#[cfg_attr(feature = "borsh", derive(borsh::BorshSerialize, borsh::BorshDeserialize))]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BattleState {
    pub sides: [SideState; 2],
    pub seed: [u8; 32],
    pub ctr: u16,
    pub round: u8,
    pub done: u8,
    pub winner: u8,
}

#[cfg_attr(feature = "anchor", derive(anchor_lang::AnchorSerialize, anchor_lang::AnchorDeserialize))]
#[cfg_attr(feature = "borsh", derive(borsh::BorshSerialize, borsh::BorshDeserialize))]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SimOutcome {
    pub winner_side: u8,
    pub rounds: u8,
    pub hp_share_a: u16,
    pub hp_share_b: u16,
}

#[cfg_attr(feature = "anchor", derive(anchor_lang::AnchorSerialize, anchor_lang::AnchorDeserialize))]
#[cfg_attr(feature = "borsh", derive(borsh::BorshSerialize, borsh::BorshDeserialize))]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Action {
    pub round: u8,
    pub side: u8,
    pub slot: u8,
    #[cfg_attr(feature = "serde", serde(rename = "targetSlot"))]
    pub target_slot: u8,
    #[cfg_attr(feature = "serde", serde(rename = "cardId"))]
    pub card_id: u8,
    pub damage: u32,
    pub crit: bool,
    pub dodged: bool,
    #[cfg_attr(feature = "serde", serde(rename = "targetHpAfter"))]
    pub target_hp_after: u32,
    #[cfg_attr(feature = "serde", serde(rename = "selfHpAfter"))]
    pub self_hp_after: u32,
    pub kind: u8,
    #[cfg_attr(feature = "serde", serde(rename = "targetCardId"))]
    pub target_card_id: u8,
}

#[derive(Clone, Copy, Debug, Default)]
struct Turn {
    side: u8,
    slot: u8,
    idx: u8,
    first: bool,
    spd: u32,
}

#[derive(Clone, Copy, Debug, Default)]
struct Hit {
    damage: u32,
    self_damage: u32,
    crit: bool,
    dodged: bool,
}

/// Floor(ATK * 1000 / (50 + DEF))
#[inline]
pub fn base_damage(atk_eff: u64, def_eff: u64) -> u64 {
    (atk_eff * 1000) / (50 + def_eff)
}

fn init_side(tier: u8) -> SideState {
    assert!(tier < 3, "invalid tier");
    let mut s = SideState {
        cards: [CardState::default(); 8],
        active: [NONE; 3],
        bench: [NONE; 5],
        tier,
    };
    for i in 0..8u8 {
        let id = tier * 8 + i;
        let st = card_stats(id);
        let max_hp = u16::from(st.hp) * 50;
        s.cards[i as usize] = CardState {
            id,
            hp: max_hp,
            max_hp,
            atk: st.atk,
            def: st.def,
            spd: st.spd,
            atk_bonus: 0,
            def_bps: 0,
            crit_bonus: 0,
            widen: 0,
            halved: 0,
            shield_used: 0,
            used: 0,
        };
        if i < 3 {
            s.active[i as usize] = i;
        } else {
            s.bench[(i - 3) as usize] = i;
        }
    }
    s
}

impl BattleState {
    pub fn new(seed: [u8; 32], tier_a: u8, tier_b: u8) -> Self {
        assert!(tier_a < 3 && tier_b < 3, "invalid tier");
        Self {
            sides: [init_side(tier_a), init_side(tier_b)],
            seed,
            ctr: 0,
            round: 0,
            done: 0,
            winner: 2,
        }
    }

    pub fn outcome(&self) -> SimOutcome {
        SimOutcome {
            winner_side: self.winner,
            rounds: self.round,
            hp_share_a: self.share(0),
            hp_share_b: self.share(1),
        }
    }

    /// Advances exactly one round (or finalizes immediately if round >= 15).
    /// Calling this in a loop until `self.done != 0` is bit-identical to `simulate`.
    pub fn step_round(&mut self, mut log: Option<&mut Vec<Action>>) -> bool {
        if self.done != 0 || self.round >= 15 {
            if self.done == 0 {
                self.finalize_timeout();
            }
            return true;
        }
        self.round += 1;
        self.play_round(log.as_deref_mut());
        if self.done == 0 && self.round == 15 {
            self.finalize_timeout();
        }
        self.done != 0
    }

    fn finalize_timeout(&mut self) {
        let a = self.share(0);
        let b = self.share(1);
        self.winner = if a > b { 0 } else if b > a { 1 } else { 2 };
        self.done = 1;
    }

    fn roll(&mut self, n: u64) -> u64 {
        let ctr_bytes = self.ctr.to_le_bytes();
        self.ctr = self.ctr.wrapping_add(1);
        #[cfg(all(feature = "anchor", target_os = "solana"))]
        let digest = solana_sha256_hasher::hashv(&[&self.seed[..], &ctr_bytes[..]]).to_bytes();
        #[cfg(not(all(feature = "anchor", target_os = "solana")))]
        let digest: [u8; 32] = {
            let mut h = Sha256::new();
            h.update(&self.seed);
            h.update(&ctr_bytes);
            h.finalize().into()
        };
        let val = u64::from_le_bytes(digest[..8].try_into().unwrap());
        val % n
    }

    fn play_round(&mut self, mut log: Option<&mut Vec<Action>>) {
        for s in 0..2 {
            for i in 0..8 {
                self.sides[s].cards[i].shield_used = 0;
            }
        }
        let tie = self.roll(2) as u8;
        let (order, count) = self.order(tie);
        for i in 0..count {
            let t = order[i];
            let s = &self.sides[t.side as usize];
            if s.active[t.slot as usize] != t.idx || s.cards[t.idx as usize].hp == 0 {
                continue;
            }
            self.act(t, log.as_deref_mut());
            if self.done != 0 {
                return;
            }
        }
        self.end_of_round(log);
    }

    fn order(&self, tie: u8) -> ([Turn; 6], usize) {
        let mut order = [Turn::default(); 6];
        let mut count = 0usize;
        for side in 0..2u8 {
            let s = &self.sides[side as usize];
            let e = &self.sides[1 - side as usize];
            for slot in 0..3u8 {
                let idx = s.active[slot as usize];
                if idx == NONE {
                    continue;
                }
                let k = s.cards[idx as usize];
                let t = Turn {
                    side,
                    slot,
                    idx,
                    first: k.id == COMET,
                    spd: self.eff_spd(&k, e),
                };
                let mut j = count;
                count += 1;
                while j > 0 && Self::before(t, order[j - 1], tie) {
                    order[j] = order[j - 1];
                    j -= 1;
                }
                order[j] = t;
            }
        }
        (order, count)
    }

    fn eff_spd(&self, k: &CardState, enemy: &SideState) -> u32 {
        let mut spd = u32::from(k.spd);
        if k.id != KESTREL {
            return spd;
        }
        for i in 0..3 {
            let idx = enemy.active[i];
            if idx != NONE {
                let es = u32::from(enemy.cards[idx as usize].spd);
                if es > spd {
                    spd = es;
                }
            }
        }
        spd
    }

    fn before(a: Turn, b: Turn, tie: u8) -> bool {
        if a.first != b.first {
            return a.first;
        }
        if a.spd != b.spd {
            return a.spd > b.spd;
        }
        if a.side != b.side {
            return a.side == tie;
        }
        a.slot < b.slot
    }

    fn act(&mut self, t: Turn, mut log: Option<&mut Vec<Action>>) {
        let hits = if self.sides[t.side as usize].cards[t.idx as usize].id == KRAKEN {
            2
        } else {
            1
        };
        for _ in 0..hits {
            if self.sides[t.side as usize].cards[t.idx as usize].hp == 0 {
                return;
            }
            let target_slot = self.target_slot(1 - t.side as usize, t.slot);
            if target_slot == NONE {
                return;
            }
            self.hit(t, target_slot, log.as_deref_mut());
            if self.done != 0 {
                return;
            }
        }
    }

    fn target_slot(&self, enemy_side: usize, slot: u8) -> u8 {
        let e = &self.sides[enemy_side];
        if e.active[slot as usize] != NONE {
            return slot;
        }
        let mut best = NONE;
        let mut low = u16::MAX;
        for i in 0..3u8 {
            let idx = e.active[i as usize];
            if idx != NONE && e.cards[idx as usize].hp < low {
                low = e.cards[idx as usize].hp;
                best = i;
            }
        }
        best
    }

    fn hit(&mut self, t: Turn, target_slot: u8, mut log: Option<&mut Vec<Action>>) {
        let side = t.side as usize;
        let opp = 1 - side;
        let atk_idx = t.idx as usize;
        let def_idx = self.sides[opp].active[target_slot as usize] as usize;

        let h = self.compute_hit(side, atk_idx, opp, def_idx);
        self.apply_hit(side, atk_idx, opp, def_idx, h);

        let a = self.sides[side].cards[atk_idx];
        let d = self.sides[opp].cards[def_idx];

        if let Some(entries) = log.as_deref_mut() {
            entries.push(Action {
                round: self.round,
                side: t.side,
                slot: t.slot,
                target_slot,
                card_id: a.id,
                damage: h.damage,
                crit: h.crit,
                dodged: h.dodged,
                target_hp_after: u32::from(d.hp),
                self_hp_after: u32::from(a.hp),
                kind: 0,
                target_card_id: d.id,
            });
        }

        if d.hp == 0 {
            self.faint(opp, target_slot as usize, log.as_deref_mut());
        }
        if self.sides[side].cards[atk_idx].hp == 0 {
            self.faint(side, t.slot as usize, log.as_deref_mut());
        }
        self.check_done();
    }

    fn compute_hit(&mut self, side: usize, atk_idx: usize, opp: usize, def_idx: usize) -> Hit {
        let mut h = Hit::default();
        let a = self.sides[side].cards[atk_idx];
        let d = self.sides[opp].cards[def_idx];
        let tier = self.sides[side].tier;

        let lynx_mod = if a.id == LYNX && self.round == 1 { 1000u64 } else { 0 };
        let atk_eff = ((u64::from(a.atk) + u64::from(a.atk_bonus)) * (10000 + lynx_mod)) / 10000;

        let mut def_mod = 10000u64 + u64::from(d.def_bps);
        if d.id == BEAR && u64::from(d.hp) * 2 < u64::from(d.max_hp) {
            def_mod += 1500;
        }
        if d.widen > 0 {
            def_mod -= 1000;
        }
        let mut def_eff = (u64::from(d.def) * def_mod) / 10000;
        if a.id == RAM && a.used == 0 {
            self.sides[side].cards[atk_idx].used = 1;
            def_eff /= 2;
        }

        let dmg_roll = 90 + self.roll(21);
        let mut dmg = (base_damage(atk_eff, def_eff) * dmg_roll) / 100;

        let (crit_bps, crit_mul) = tier_crit(tier);
        if self.roll(10000) < crit_bps + u64::from(a.crit_bonus) && !self.audit(opp) {
            h.crit = true;
            dmg = (dmg * crit_mul) / 100;
        }

        if a.id == KRAKEN {
            dmg = (dmg * 60) / 100;
        }
        if a.id == RAPTOR {
            if self.roll(100) < 60 {
                dmg *= 2;
            } else {
                dmg /= 2;
                h.self_damage = u32::from(a.max_hp / 10);
            }
        }

        if d.id == MANTIS && self.roll(100) < 20 {
            h.dodged = true;
            return h;
        }
        if d.id == PEGSHELL && d.shield_used == 0 {
            self.sides[opp].cards[def_idx].shield_used = 1;
            return h;
        }
        if d.id == TORTOISE {
            dmg = (dmg * 90) / 100;
        }
        if dmg == 0 {
            dmg = 1;
        }
        h.damage = dmg as u32;
        h
    }

    fn apply_hit(&mut self, side: usize, atk_idx: usize, opp: usize, def_idx: usize, h: Hit) {
        let dmg = h.damage as u16;
        let atk_id = self.sides[side].cards[atk_idx].id;
        let def_id = self.sides[opp].cards[def_idx].id;
        if dmg > 0 {
            {
                let d = &mut self.sides[opp].cards[def_idx];
                if dmg >= d.hp {
                    if d.id == BISON && d.used == 0 {
                        d.used = 1;
                        d.hp = 1;
                    } else {
                        d.hp = 0;
                    }
                } else {
                    d.hp -= dmg;
                }
                if atk_id == WOLF && u32::from(d.hp) * 5 < u32::from(d.max_hp) {
                    d.hp = 0;
                }
            }
            if def_id == CRAB {
                let a = &mut self.sides[side].cards[atk_idx];
                a.hp = a.hp.saturating_sub(dmg / 10);
            }
            if atk_id == WASP && self.sides[side].cards[atk_idx].hp > 0 {
                let amount = ((u32::from(dmg) * 30) / 100) as u16;
                Self::heal_card(&mut self.sides[side].cards[atk_idx], amount);
            }
            if atk_id == SERPENT {
                self.sides[opp].cards[def_idx].widen = 2;
            }
            if atk_id == HYDRA {
                self.sides[opp].cards[def_idx].halved = 1;
            }
        }
        if h.self_damage > 0 {
            let a = &mut self.sides[side].cards[atk_idx];
            a.hp = a.hp.saturating_sub(h.self_damage as u16);
        }
    }

    fn audit(&mut self, enemy_side: usize) -> bool {
        for i in 0..3 {
            let idx = self.sides[enemy_side].active[i];
            if idx == NONE {
                continue;
            }
            let k = &mut self.sides[enemy_side].cards[idx as usize];
            if k.id == OWL && k.used == 0 && k.hp > 0 {
                k.used = 1;
                return true;
            }
        }
        false
    }

    fn heal_card(k: &mut CardState, mut amount: u16) -> u16 {
        if k.hp == 0 || amount == 0 {
            return 0;
        }
        if k.halved != 0 {
            k.halved = 0;
            amount /= 2;
        }
        let room = k.max_hp - k.hp;
        let restored = amount.min(room);
        k.hp += restored;
        restored
    }

    fn faint(&mut self, side: usize, slot: usize, mut log: Option<&mut Vec<Action>>) {
        let gone = self.sides[side].active[slot];
        for i in 0..8u8 {
            let k = &mut self.sides[side].cards[i as usize];
            if k.id == GOLEM && k.hp > 0 && i != gone && k.def_bps < 3000 {
                k.def_bps += 1000;
            }
        }
        let (pos, next) = self.first_bench(side);
        self.sides[side].active[slot] = next;
        if next == NONE {
            return;
        }
        self.sides[side].bench[pos as usize] = NONE;
        let incoming = self.sides[side].cards[next as usize];
        let outgoing = self.sides[side].cards[gone as usize];
        if let Some(entries) = log.as_deref_mut() {
            entries.push(Action {
                round: self.round,
                side: side as u8,
                slot: slot as u8,
                target_slot: slot as u8,
                card_id: incoming.id,
                damage: 0,
                crit: false,
                dodged: false,
                target_hp_after: u32::from(outgoing.hp),
                self_hp_after: u32::from(incoming.hp),
                kind: 3,
                target_card_id: outgoing.id,
            });
        }
    }

    fn first_bench(&self, side: usize) -> (u8, u8) {
        let s = &self.sides[side];
        for i in 0..5u8 {
            let b = s.bench[i as usize];
            if b != NONE && s.cards[b as usize].hp > 0 {
                return (i, b);
            }
        }
        (NONE, NONE)
    }

    fn check_done(&mut self) {
        let a_alive = self.sides[0].cards.iter().any(|c| c.hp > 0);
        let b_alive = self.sides[1].cards.iter().any(|c| c.hp > 0);
        if a_alive && b_alive {
            return;
        }
        self.done = 1;
        self.winner = if a_alive { 0 } else if b_alive { 1 } else { 2 };
    }

    fn end_of_round(&mut self, mut log: Option<&mut Vec<Action>>) {
        self.heal_step(0, log.as_deref_mut());
        self.heal_step(1, log.as_deref_mut());
        self.growth_step(0);
        self.growth_step(1);
        self.swap_step(0, log.as_deref_mut());
        self.swap_step(1, log.as_deref_mut());
        for side in 0..2 {
            for i in 0..8 {
                if self.sides[side].cards[i].widen > 0 {
                    self.sides[side].cards[i].widen -= 1;
                }
            }
        }
    }

    fn heal_step(&mut self, side: usize, mut log: Option<&mut Vec<Action>>) {
        for slot in 0..3u8 {
            let idx = self.sides[side].active[slot as usize];
            if idx == NONE {
                continue;
            }
            let (id, max_hp) = {
                let k = &self.sides[side].cards[idx as usize];
                (k.id, k.max_hp)
            };
            let amount = if id == SENTINEL {
                max_hp / 20
            } else if id == BEETLE {
                ((u32::from(max_hp) * 3) / 100) as u16
            } else {
                0
            };
            if amount == 0 {
                continue;
            }
            let k = &mut self.sides[side].cards[idx as usize];
            let restored = Self::heal_card(k, amount);
            let hp_after = k.hp;
            if restored > 0 {
                if let Some(entries) = log.as_deref_mut() {
                    entries.push(Action {
                        round: self.round,
                        side: side as u8,
                        slot,
                        target_slot: slot,
                        card_id: id,
                        damage: u32::from(restored),
                        crit: false,
                        dodged: false,
                        target_hp_after: u32::from(hp_after),
                        self_hp_after: u32::from(hp_after),
                        kind: 1,
                        target_card_id: id,
                    });
                }
            }
        }
    }

    fn growth_step(&mut self, side: usize) {
        for slot in 0..3 {
            let idx = self.sides[side].active[slot];
            if idx == NONE {
                continue;
            }
            let k = &mut self.sides[side].cards[idx as usize];
            if k.id == HERON && k.atk_bonus < 10 {
                k.atk_bonus += 2;
            }
            if k.id == PANTHER && k.crit_bonus < 2500 {
                k.crit_bonus += 500;
            }
        }
    }

    fn swap_step(&mut self, side: usize, mut log: Option<&mut Vec<Action>>) {
        for slot in 0..3u8 {
            let idx = self.sides[side].active[slot as usize];
            if idx == NONE {
                continue;
            }
            let (id, hp, max_hp, used) = {
                let k = &self.sides[side].cards[idx as usize];
                (k.id, k.hp, k.max_hp, k.used)
            };
            if used != 0 {
                continue;
            }
            if id == SPRITE && u32::from(hp) * 10 < u32::from(max_hp) * 3 {
                if self.swap_slot(side, slot as usize, log.as_deref_mut()) {
                    self.sides[side].cards[idx as usize].used = 1;
                }
            } else if id == FOX {
                let low = self.lowest_below_40(side);
                if low != NONE && self.swap_slot(side, low as usize, log.as_deref_mut()) {
                    self.sides[side].cards[idx as usize].used = 1;
                }
            }
        }
    }

    fn lowest_below_40(&self, side: usize) -> u8 {
        let s = &self.sides[side];
        let mut best = NONE;
        let mut low = u16::MAX;
        for i in 0..3u8 {
            let idx = s.active[i as usize];
            if idx == NONE {
                continue;
            }
            let k = s.cards[idx as usize];
            if u32::from(k.hp) * 10 < u32::from(k.max_hp) * 4 && k.hp < low {
                low = k.hp;
                best = i;
            }
        }
        best
    }

    fn swap_slot(&mut self, side: usize, slot: usize, mut log: Option<&mut Vec<Action>>) -> bool {
        let (pos, next) = self.first_bench(side);
        if next == NONE {
            return false;
        }
        let out = self.sides[side].active[slot];
        self.sides[side].active[slot] = next;
        self.sides[side].bench[pos as usize] = out;
        let incoming = self.sides[side].cards[next as usize];
        let outgoing = self.sides[side].cards[out as usize];
        if let Some(entries) = log.as_deref_mut() {
            entries.push(Action {
                round: self.round,
                side: side as u8,
                slot: slot as u8,
                target_slot: slot as u8,
                card_id: incoming.id,
                damage: 0,
                crit: false,
                dodged: false,
                target_hp_after: u32::from(outgoing.hp),
                self_hp_after: u32::from(incoming.hp),
                kind: 2,
                target_card_id: outgoing.id,
            });
        }
        true
    }

    fn share(&self, side: usize) -> u16 {
        let mut cur = 0u64;
        let mut max = 0u64;
        for c in &self.sides[side].cards {
            cur += u64::from(c.hp);
            max += u64::from(c.max_hp);
        }
        ((cur * 10000) / max) as u16
    }
}

pub fn simulate(seed: [u8; 32], tier_a: u8, tier_b: u8) -> SimOutcome {
    let mut state = BattleState::new(seed, tier_a, tier_b);
    while state.done == 0 {
        state.step_round(None);
    }
    state.outcome()
}

pub fn simulate_with_log(seed: [u8; 32], tier_a: u8, tier_b: u8) -> (SimOutcome, Vec<Action>) {
    let mut state = BattleState::new(seed, tier_a, tier_b);
    let mut log = Vec::with_capacity(256);
    while state.done == 0 {
        state.step_round(Some(&mut log));
    }
    (state.outcome(), log)
}

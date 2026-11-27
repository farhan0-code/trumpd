use std::cell::RefCell;

use crate::battle::{simulate, simulate_with_log, Action, SimOutcome};
use crate::elo::update_pair;

#[derive(serde::Serialize)]
struct WasmLogResponse {
    #[serde(rename = "winnerSide")]
    winner_side: u8,
    rounds: u8,
    #[serde(rename = "hpShareA")]
    hp_share_a: u16,
    #[serde(rename = "hpShareB")]
    hp_share_b: u16,
    log: Vec<Action>,
}

thread_local! {
    static LAST_OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Allocate `len` bytes inside WASM linear memory for JS input writes.
#[no_mangle]
pub extern "C" fn wasm_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// Free a buffer previously allocated with `wasm_alloc`.
#[no_mangle]
pub unsafe extern "C" fn wasm_dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        drop(Vec::from_raw_parts(ptr, len, len));
    }
}

/// Returns pointer to static output buffer populated by `wasm_simulate_json`.
#[no_mangle]
pub extern "C" fn wasm_output_ptr() -> *const u8 {
    LAST_OUTPUT.with(|cell| cell.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn wasm_output_len() -> usize {
    LAST_OUTPUT.with(|cell| cell.borrow().len())
}

/// Packed outcome: `(winner_side) | (rounds << 8) | (hp_share_a << 16) | (hp_share_b << 32)`.
#[no_mangle]
pub unsafe extern "C" fn wasm_simulate(seed_ptr: *const u8, tier_a: u8, tier_b: u8) -> u64 {
    let mut seed = [0u8; 32];
    std::ptr::copy_nonoverlapping(seed_ptr, seed.as_mut_ptr(), 32);
    let SimOutcome {
        winner_side,
        rounds,
        hp_share_a,
        hp_share_b,
    } = simulate(seed, tier_a, tier_b);
    u64::from(winner_side)
        | (u64::from(rounds) << 8)
        | (u64::from(hp_share_a) << 16)
        | (u64::from(hp_share_b) << 32)
}

/// Simulates with full action log, writing JSON into `LAST_OUTPUT` and returning byte length.
#[no_mangle]
pub unsafe extern "C" fn wasm_simulate_json(seed_ptr: *const u8, tier_a: u8, tier_b: u8) -> usize {
    let mut seed = [0u8; 32];
    std::ptr::copy_nonoverlapping(seed_ptr, seed.as_mut_ptr(), 32);
    let (outcome, log) = simulate_with_log(seed, tier_a, tier_b);
    let payload = WasmLogResponse {
        winner_side: outcome.winner_side,
        rounds: outcome.rounds,
        hp_share_a: outcome.hp_share_a,
        hp_share_b: outcome.hp_share_b,
        log,
    };
    let bytes = serde_json::to_vec(&payload).unwrap_or_default();
    let len = bytes.len();
    LAST_OUTPUT.with(|cell| {
        *cell.borrow_mut() = bytes;
    });
    len
}

/// Packed Elo update: `(new_a as u64) | ((new_b as u64) << 32)`.
#[no_mangle]
pub extern "C" fn wasm_elo_update(rating_a: u32, rating_b: u32, winner_side: u8) -> u64 {
    let (a, b) = update_pair(rating_a, rating_b, winner_side);
    u64::from(a) | (u64::from(b) << 32)
}

// Loads crates/engine compiled to /engine.wasm for exact bit-identical client replay & Elo math.
export type EngineAction = {
  round: number;
  side: number;
  slot: number;
  targetSlot: number;
  cardId: number;
  damage: number;
  crit: boolean;
  dodged: boolean;
  targetHpAfter: number;
  selfHpAfter: number;
  kind: number;
  targetCardId: number;
};

export type EngineSimOutcome = {
  winnerSide: number;
  rounds: number;
  hpShareA: number;
  hpShareB: number;
};

type WasmExports = {
  memory: WebAssembly.Memory;
  wasm_alloc: (len: number) => number;
  wasm_dealloc: (ptr: number, len: number) => void;
  wasm_output_ptr: () => number;
  wasm_output_len: () => number;
  wasm_simulate: (seedPtr: number, tierA: number, tierB: number) => bigint;
  wasm_simulate_json: (seedPtr: number, tierA: number, tierB: number) => number;
  wasm_elo_update: (ratingA: number, ratingB: number, outcome: number) => bigint;
};

let cached: Promise<WasmExports> | null = null;

async function loadWasmBytes(): Promise<Uint8Array> {
  const r = await fetch("/engine.wasm");
  if (!r.ok) throw new Error(`Failed to fetch /engine.wasm: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

async function getWasm(): Promise<WasmExports> {
  if (!cached) {
    cached = loadWasmBytes().then(async (bytes) => {
      const { instance } = await WebAssembly.instantiate(bytes, {});
      return instance.exports as unknown as WasmExports;
    });
  }
  return cached;
}

export function normalizeSeed(seed: Uint8Array | number[] | string): Uint8Array {
  if (typeof seed === "string") {
    const hex = seed.startsWith("0x") ? seed.slice(2) : seed;
    const out = new Uint8Array(32);
    for (let i = 0; i < 32 && i * 2 + 1 < hex.length; i++) {
      out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  return Uint8Array.from(seed).slice(0, 32);
}

export function decodeWasmJsonPayload(jsonText: string): { outcome: EngineSimOutcome; actions: EngineAction[] } {
  const parsed = JSON.parse(jsonText) as EngineSimOutcome & { log: EngineAction[] };
  return {
    outcome: {
      winnerSide: Number(parsed.winnerSide),
      rounds: Number(parsed.rounds),
      hpShareA: Number(parsed.hpShareA),
      hpShareB: Number(parsed.hpShareB),
    },
    actions: parsed.log ?? [],
  };
}

export async function simulateWithLogWasm(
  seed: Uint8Array | number[] | string,
  tierA: number,
  tierB: number
): Promise<{ outcome: EngineSimOutcome; actions: EngineAction[] }> {
  const w = await getWasm();
  const s = normalizeSeed(seed);
  const ptr = w.wasm_alloc(32);
  try {
    new Uint8Array(w.memory.buffer, ptr, 32).set(s);
    const len = w.wasm_simulate_json(ptr, tierA, tierB);
    const outPtr = w.wasm_output_ptr();
    const outLen = w.wasm_output_len() || len;
    const jsonText = new TextDecoder().decode(new Uint8Array(w.memory.buffer, outPtr, outLen));
    return decodeWasmJsonPayload(jsonText);
  } finally {
    w.wasm_dealloc(ptr, 32);
  }
}

export async function simulateWasm(
  seed: Uint8Array | number[] | string,
  tierA: number,
  tierB: number
): Promise<EngineSimOutcome> {
  const w = await getWasm();
  const s = normalizeSeed(seed);
  const ptr = w.wasm_alloc(32);
  try {
    new Uint8Array(w.memory.buffer, ptr, 32).set(s);
    const packed = BigInt(w.wasm_simulate(ptr, tierA, tierB));
    return {
      winnerSide: Number(packed & 0xffn),
      rounds: Number((packed >> 8n) & 0xffn),
      hpShareA: Number((packed >> 16n) & 0xffffn),
      hpShareB: Number((packed >> 32n) & 0xffffn),
    };
  } finally {
    w.wasm_dealloc(ptr, 32);
  }
}

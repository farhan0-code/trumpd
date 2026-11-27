// Concurrency-safe finalization helper (adopted from UltraPong):
// If two clients race to undelegate/settle at terminal battle state, verify L1 ownership before throwing.
export async function ensureCommitted({
  isCommitted,
  finalize,
  wait,
}: {
  isCommitted: () => Promise<boolean>;
  finalize: () => Promise<unknown>;
  wait: () => Promise<void>;
}) {
  if (await isCommitted()) return;
  let failure: unknown;
  try {
    await finalize();
  } catch (e) {
    failure = e;
  }
  for (let i = 0; i < 40; i++) {
    if (await isCommitted()) return;
    await wait();
  }
  throw (
    failure ??
    new Error("Final state is still committing back to Solana Devnet. Retry settlement in a moment.")
  );
}

export function isTerminalRace(error: unknown): boolean {
  return /"Custom"\s*:\s*(3007|6006|6012)|InvalidMatchPhase|AccountOwnedByWrongProgram/i.test(String(error));
}

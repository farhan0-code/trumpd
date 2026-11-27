// Client-side commit-reveal salt store + deterministic browser SHA-256 commitment helper.
const KEY_PREFIX = "trumpd.match.salt.";

export async function sha256Bytes(input: Uint8Array): Promise<Uint8Array> {
  const buf = new Uint8Array(input).buffer;
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return new Uint8Array(digest);
}

export async function makeSaltCommitment(saltInput?: Uint8Array): Promise<{
  salt: number[];
  commit: number[];
}> {
  const salt = saltInput ?? crypto.getRandomValues(new Uint8Array(32));
  const commit = await sha256Bytes(salt);
  return { salt: Array.from(salt), commit: Array.from(commit) };
}

export function saveMatchSalt(matchId: string | bigint, side: 0 | 1, salt: number[]) {
  try {
    localStorage.setItem(`${KEY_PREFIX}${matchId}.${side}`, JSON.stringify(salt));
  } catch {}
}

export function loadMatchSalt(matchId: string | bigint, side: 0 | 1): number[] | null {
  try {
    const raw = localStorage.getItem(`${KEY_PREFIX}${matchId}.${side}`);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.length === 32 ? arr : null;
  } catch {
    return null;
  }
}

export const ZERO_32: number[] = Array(32).fill(0);

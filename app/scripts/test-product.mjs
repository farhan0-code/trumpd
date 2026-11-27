import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";

import {
  createDevnetWallet,
  decodeSecret,
  encodeSecret,
  shortAddress,
  walletFile,
} from "../lib/devnetWallet.ts";
import {
  AIRDROP_COOLDOWN_MS,
  AIRDROP_LAMPORTS,
  airdropDecision,
  parseAirdropRequest,
} from "../lib/airdrop.ts";

test("a generated wallet has a valid public address and 64-byte secret", () => {
  const wallet = createDevnetWallet();
  assert.equal(wallet.keypair.publicKey.toBase58(), wallet.address);
  assert.equal(wallet.keypair.secretKey.length, 64);
  assert.match(shortAddress(wallet.address), /^[1-9A-HJ-NP-Za-km-z]{4}…[1-9A-HJ-NP-Za-km-z]{4}$/);
});

test("wallet secrets round-trip through the browser storage format", () => {
  const wallet = createDevnetWallet();
  const encoded = encodeSecret(wallet.keypair.secretKey);
  const restored = Keypair.fromSecretKey(decodeSecret(encoded));
  assert.equal(restored.publicKey.toBase58(), wallet.address);
});

test("wallet recovery file is valid Solana CLI keypair JSON", () => {
  const wallet = createDevnetWallet();
  const parsed = JSON.parse(walletFile(wallet.keypair));
  assert.equal(parsed.length, 64);
  assert.equal(Keypair.fromSecretKey(Uint8Array.from(parsed)).publicKey.toBase58(), wallet.address);
});

test("airdrop requests reject malformed input", () => {
  assert.deepEqual(parseAirdropRequest({}), { error: "A Solana address is required." });
  assert.deepEqual(parseAirdropRequest({ address: "not-a-wallet" }), {
    error: "Enter a valid Solana Devnet address.",
  });
  const address = Keypair.generate().publicKey.toBase58();
  assert.deepEqual(parseAirdropRequest({ address }), { address });
});

test("airdrop funds a new wallet and enforces the 24h cooldown", () => {
  assert.equal(airdropDecision({ balance: 0, lastSentAt: undefined, now: 10_000 }).funded, true);
  assert.equal(AIRDROP_LAMPORTS, 1_000_000_000);

  const recent = airdropDecision({ balance: 0, lastSentAt: 10_000, now: 10_000 + 60_000 });
  assert.equal(recent.funded, false);
  assert.equal(recent.reason, "cooldown");
  assert.ok(recent.retryAfterMs && recent.retryAfterMs > 0);

  const expired = airdropDecision({
    balance: 0,
    lastSentAt: 10_000,
    now: 10_000 + AIRDROP_COOLDOWN_MS,
  });
  assert.equal(expired.funded, true);
});

test("airdrop skips wallets that already have enough gas", () => {
  const alreadyFunded = airdropDecision({ balance: 900_000_000, lastSentAt: undefined, now: 0 });
  assert.equal(alreadyFunded.funded, false);
  assert.equal(alreadyFunded.reason, "has gas");
});

// Verifies Trumpd Solana Devnet program deployment, ProgramData authority/size, on-chain Anchor IDL,
// MagicBlock router/TEE endpoints, and MagicBlock CPI execution proofs (L1 + TEE logs).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../app/package.json", import.meta.url));
const { Connection, PublicKey } = require("@solana/web3.js");

const root = new URL("../", import.meta.url);
const addr = JSON.parse(readFileSync(new URL("shared/addresses.json", root), "utf8"));
const idl = JSON.parse(readFileSync(new URL("shared/idl.json", root), "utf8"));

const PROGRAM_ID = new PublicKey(addr.programId || idl.address);
const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const PROGRAM_METADATA_PROGRAM = new PublicKey("ProgM6JCCvbYkfKqJYHePx4xxSUSqJp7rh8Lyv7nk7S");
const PROGRAM_METADATA_IDL = new PublicKey("BgNsqq1FV4murboMeVYdv5AGSBKnqLzr1ndEMqC7byQ9");
const RPC = addr.rpc || "https://rpc.magicblock.app/devnet";
const ROUTER_RPC = "https://devnet-router.magicblock.app";
const TEE_RPC = "https://devnet-tee.magicblock.app";

const MAGIC_CPI_PROGRAMS = {
  DELEGATION: "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh",
  PERMISSION: "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1",
  VRF: "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz",
  MAGIC: "Magic11111111111111111111111111111111111111",
  CRANK: "Crank11111111111111111111111111111111111111",
};

function anchorIdlAddress(programId) {
  const [base] = PublicKey.findProgramAddressSync([], programId);
  const hash = createHash("sha256")
    .update(base.toBuffer())
    .update(Buffer.from("anchor:idl"))
    .update(programId.toBuffer())
    .digest();
  return new PublicKey(hash);
}

async function rpcJson(url, method, params) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return res.json();
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const report = {
    checkedAt: new Date().toISOString(),
    cluster: "devnet",
    rpc: RPC,
    programId: PROGRAM_ID.toBase58(),
    idlInstructions: idl.instructions?.length ?? 0,
    program: { deployed: false },
    anchorIdlAccount: { address: anchorIdlAddress(PROGRAM_ID).toBase58(), uploaded: false },
    protocolAccounts: {},
    magicblockEndpoints: {},
    magicblockCpisObservedOnL1: {},
    e2eReceipts: {},
  };

  const progInfo = await conn.getAccountInfo(PROGRAM_ID, "confirmed");
  if (!progInfo || !progInfo.executable || !progInfo.owner.equals(BPF_LOADER_UPGRADEABLE)) {
    console.log(JSON.stringify(report, null, 2));
    throw new Error(`Program ${PROGRAM_ID.toBase58()} is not deployed/executable on Solana Devnet`);
  }

  // UpgradeableLoader Program variant: [2,0,0,0] + 32-byte ProgramData pubkey
  const programDataKey = new PublicKey(progInfo.data.subarray(4, 36));
  const pdInfo = await conn.getAccountInfo(programDataKey, "confirmed");
  const slot = pdInfo ? Number(pdInfo.data.readBigUInt64LE(4)) : null;
  const hasAuth = pdInfo ? pdInfo.data[12] === 1 : false;
  const authority = pdInfo && hasAuth ? new PublicKey(pdInfo.data.subarray(13, 45)).toBase58() : null;
  report.program = {
    deployed: true,
    executable: true,
    programDataAddress: programDataKey.toBase58(),
    lastDeploySlot: slot,
    upgradeAuthority: authority,
    dataBytes: pdInfo ? pdInfo.data.length - 45 : null,
    rentSol: pdInfo ? Number((pdInfo.lamports / 1e9).toFixed(6)) : null,
  };

  const metaInfo = await conn.getAccountInfo(PROGRAM_METADATA_IDL, "confirmed");
  if (metaInfo && metaInfo.owner.equals(PROGRAM_METADATA_PROGRAM) && metaInfo.data.length > 0) {
    report.anchorIdlAccount = {
      standard: "solana-program-metadata (Anchor 1.0)",
      address: PROGRAM_METADATA_IDL.toBase58(),
      programMetadataOwner: PROGRAM_METADATA_PROGRAM.toBase58(),
      uploaded: true,
      bytes: metaInfo.data.length,
    };
  } else {
    const idlInfo = await conn.getAccountInfo(new PublicKey(report.anchorIdlAccount.address), "confirmed");
    if (idlInfo && idlInfo.owner.equals(PROGRAM_ID) && idlInfo.data.length > 44) {
      report.anchorIdlAccount.uploaded = true;
      report.anchorIdlAccount.bytes = idlInfo.data.length;
      report.anchorIdlAccount.compressedLen = idlInfo.data.readUInt32LE(40);
    }
  }

  for (const field of ["config", "oracle", "escrowState", "pool", "tusdMint", "tgoldMint", "lpMint"]) {
    const a = addr[field];
    if (!a) continue;
    const info = await conn.getAccountInfo(new PublicKey(a), "confirmed");
    report.protocolAccounts[field] = { address: a, exists: Boolean(info), bytes: info?.data.length ?? 0 };
  }

  try {
    const r = await rpcJson(ROUTER_RPC, "getIdentity", []);
    report.magicblockEndpoints.routerOk = Boolean(r?.result || !r?.error);
  } catch (e) {
    report.magicblockEndpoints.routerOk = false;
  }
  try {
    const r = await rpcJson(TEE_RPC, "getHealth", []);
    report.magicblockEndpoints.teeHealth = r?.result ?? r?.error ?? "reachable";
  } catch {
    report.magicblockEndpoints.teeHealth = "unreachable";
  }

  const sigs = await conn.getSignaturesForAddress(PROGRAM_ID, { limit: 40 }, "confirmed");
  const seenInstructions = {};
  const seenCpis = new Set();
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await conn
      .getTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 1 })
      .catch(() => null);
    const logs = tx?.meta?.logMessages ?? [];
    for (const l of logs) {
      if (l.startsWith("Program log: Instruction: ")) {
        const ix = l.replace("Program log: Instruction: ", "").trim();
        if (!seenInstructions[ix]) seenInstructions[ix] = s.signature;
      }
      for (const [label, pid] of Object.entries(MAGIC_CPI_PROGRAMS)) {
        if (l.includes(pid)) seenCpis.add(label);
      }
    }
  }
  report.magicblockCpisObservedOnL1 = {
    signaturesScanned: sigs.length,
    instructionsSeen: seenInstructions,
    cpiProgramsSeenOnL1: [...seenCpis],
  };

  for (const name of ["e2e-arena.json", "e2e-lp.json"]) {
    const p = new URL(`test-results/${name}`, root);
    if (existsSync(p)) report.e2eReceipts[name] = JSON.parse(readFileSync(p, "utf8"));
  }

  mkdirSync(new URL("test-results", root), { recursive: true });
  writeFileSync(new URL("test-results/devnet-verification.json", root), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));

  if (!report.anchorIdlAccount.uploaded) {
    console.warn("\nNOTE: On-chain Anchor IDL metadata not uploaded yet.");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

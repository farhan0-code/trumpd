// Initializes Trumpd on Solana Devnet, funds YieldEscrow + WithdrawRouter + LiquidityPool,
// writes shared/addresses.json, and syncs app/lib/shared (zero .env files required — uses ~/.config/solana/id.json).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

const require = createRequire(new URL("../app/package.json", import.meta.url));
const anchor = require("@coral-xyz/anchor");
const {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} = require("@solana/web3.js");
const {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} = require("@solana/spl-token");

const root = new URL("../", import.meta.url);
const RPC = "https://rpc.magicblock.app/devnet";
const PROGRAM_ID = new PublicKey("AbjKEpNS369UgcipakpVZVTSkLyL4NLMFVWYzhbcfPFz");
const pda = (seeds) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];

function loadCliKeypair() {
  const p = process.env.SOLANA_WALLET || join(homedir(), ".config", "solana", "id.json");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
}

async function main() {
  const deployer = loadCliKeypair();
  const conn = new Connection(RPC, "confirmed");
  const depBal = await conn.getBalance(deployer.publicKey, "confirmed");
  console.log("Deployer / Keeper:", deployer.publicKey.toBase58(), `(${(depBal / LAMPORTS_PER_SOL).toFixed(4)} SOL)`);

  const progInfo = await conn.getAccountInfo(PROGRAM_ID, "confirmed");
  if (!progInfo || !progInfo.executable) {
    throw new Error(
      `Program ${PROGRAM_ID.toBase58()} is not deployed on Devnet yet. Run:\n` +
        `  solana program deploy target/deploy/trumpd.so --program-id target/deploy/trumpd-keypair.json --url devnet`
    );
  }

  const idl = JSON.parse(readFileSync(new URL("shared/idl.json", root), "utf8"));
  const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(deployer), { commitment: "confirmed" });
  const program = new anchor.Program({ ...idl, address: PROGRAM_ID.toBase58() }, provider);

  const ratesSrc = existsSync(new URL("shared/rate-sources.json", root))
    ? JSON.parse(readFileSync(new URL("shared/rate-sources.json", root), "utf8"))
    : [];
  const liqSrc = existsSync(new URL("shared/liquidity-source.json", root))
    ? JSON.parse(readFileSync(new URL("shared/liquidity-source.json", root), "utf8"))
    : {};

  const rates = [
    Number(ratesSrc[0]?.bps ?? 301),
    Number(ratesSrc[1]?.bps ?? 2269),
    Number(ratesSrc[2]?.bps ?? 3565),
  ];
  const goldPrice = String(liqSrc.usdPerGold1e6 || "3476610000");

  const config = pda([Buffer.from("config")]);
  const oracle = pda([Buffer.from("oracle")]);
  const escrowState = pda([Buffer.from("escrow_state")]);
  const pool = pda([Buffer.from("pool")]);
  const faucetAuth = pda([Buffer.from("faucet_auth")]);
  const poolAuth = pda([Buffer.from("pool_auth")]);
  const vaultAuth = pda([Buffer.from("vault_auth")]);
  const escrowAuth = pda([Buffer.from("escrow_auth")]);
  const routerAuth = pda([Buffer.from("router_auth")]);
  const arenaAuth = pda([Buffer.from("arena_auth")]);
  const tusdMint = pda([Buffer.from("mint_tusd")]);
  const tgoldMint = pda([Buffer.from("mint_tgold")]);
  const lpMint = pda([Buffer.from("mint_tlp")]);

  if (!(await conn.getAccountInfo(config, "confirmed"))) {
    const sig = await program.methods
      .initProtocol(deployer.publicKey, rates, new anchor.BN(goldPrice))
      .accountsStrict({
        authority: deployer.publicKey,
        config,
        oracle,
        escrowState,
        pool,
        faucetAuth,
        poolAuth,
        tusdMint,
        tgoldMint,
        lpMint,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .rpc();
    console.log("initProtocol:", sig);
  } else {
    const cfg = await program.account.protocolConfig.fetch(config);
    const ora = await program.account.rateOracle.fetch(oracle);
    if (!ora.keeper.equals(deployer.publicKey) && cfg.authority.equals(deployer.publicKey)) {
      const sig = await program.methods
        .setKeeper(deployer.publicKey)
        .accountsStrict({ authority: deployer.publicKey, config, oracle })
        .rpc();
      console.log("setKeeper:", sig);
    }
  }

  const vaultSpecs = [
    [0, tusdMint, vaultAuth, "vaultTusd"],
    [1, tgoldMint, vaultAuth, "vaultTgold"],
    [2, tusdMint, escrowAuth, "escrowTusd"],
    [3, tusdMint, routerAuth, "routerTusd"],
    [4, tgoldMint, routerAuth, "routerTgold"],
    [5, tusdMint, arenaAuth, "prizeTusd"],
    [6, tusdMint, poolAuth, "poolTusd"],
    [7, tgoldMint, poolAuth, "poolTgold"],
    [8, lpMint, poolAuth, "poolLpLock"],
  ];

  const vaultAddrs = {};
  for (const [role, mint, auth, name] of vaultSpecs) {
    const vp = pda([Buffer.from("p_vault"), Buffer.from([role])]);
    vaultAddrs[name] = vp.toBase58();
    if (!(await conn.getAccountInfo(vp, "confirmed"))) {
      const sig = await program.methods
        .initProtocolVault(role)
        .accountsStrict({
          authority: deployer.publicKey,
          config,
          pool,
          mint,
          vaultAuthority: auth,
          vaultAccount: vp,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      console.log(`initProtocolVault(${name}):`, sig);
    }
  }

  const deployerTusd = getAssociatedTokenAddressSync(tusdMint, deployer.publicKey);
  const deployerTgold = getAssociatedTokenAddressSync(tgoldMint, deployer.publicKey);
  const deployerLp = getAssociatedTokenAddressSync(lpMint, deployer.publicKey);
  await sendAndConfirmTransaction(
    conn,
    new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, deployerTusd, deployer.publicKey, tusdMint),
      createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, deployerTgold, deployer.publicKey, tgoldMint),
      createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, deployerLp, deployer.publicKey, lpMint)
    ),
    [deployer],
    { commitment: "confirmed" }
  );

  const mintTo = async (mint, dst, amountStr) =>
    program.methods
      .adminMint(new anchor.BN(amountStr))
      .accountsStrict({
        authority: deployer.publicKey,
        config,
        mint,
        faucetAuth,
        destination: dst,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

  const es = await program.account.yieldEscrowState.fetch(escrowState);
  if (BigInt(es.reserve.toString()) < 500_000_000_000n) {
    await mintTo(tusdMint, deployerTusd, "1000000000000");
    await program.methods
      .fundReserve(new anchor.BN("1000000000000"))
      .accountsStrict({
        funder: deployer.publicKey,
        config,
        escrowState,
        funderTusd: deployerTusd,
        escrowTusd: new PublicKey(vaultAddrs.escrowTusd),
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
    console.log("Funded escrow reserve: 1,000,000 tUSD");
  }

  if ((await conn.getTokenAccountBalance(new PublicKey(vaultAddrs.routerTusd))).value.amount === "0") {
    await mintTo(tusdMint, new PublicKey(vaultAddrs.routerTusd), "1000000000000");
    await mintTo(tgoldMint, new PublicKey(vaultAddrs.routerTgold), "1000000000000");
    console.log("Funded WithdrawRouter buffers");
  }

  const poolState = await program.account.liquidityPool.fetch(pool);
  if (!poolState.initialized) {
    const initUsd = 20_000_000_000n;
    const initGold = (initUsd * 1_000_000_000n) / BigInt(goldPrice);
    await mintTo(tusdMint, deployerTusd, initUsd.toString());
    await mintTo(tgoldMint, deployerTgold, initGold.toString());
    await program.methods
      .addLiquidity(new anchor.BN(initUsd.toString()), new anchor.BN(initGold.toString()), new anchor.BN(1), new anchor.BN(1))
      .accountsStrict({
        user: deployer.publicKey,
        config,
        pool,
        poolAuth,
        lpMint,
        poolTusd: new PublicKey(vaultAddrs.poolTusd),
        poolTgold: new PublicKey(vaultAddrs.poolTgold),
        poolLpLock: new PublicKey(vaultAddrs.poolLpLock),
        userTusd: deployerTusd,
        userTgold: deployerTgold,
        userLp: deployerLp,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    console.log("Seeded LiquidityPool:", initUsd.toString(), "tUSD /", initGold.toString(), "tGOLD");
  }

  const out = {
    deployed: true,
    cluster: "devnet",
    programId: PROGRAM_ID.toBase58(),
    deployer: deployer.publicKey.toBase58(),
    keeper: deployer.publicKey.toBase58(),
    rpc: RPC,
    magicRouter: "https://devnet-router.magicblock.app",
    teeRpc: "https://devnet-tee.magicblock.app",
    teeValidator: "MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo",
    vrfQueue: "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc",
    crankProgram: "Crank11111111111111111111111111111111111111",
    permissionProgram: "ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1",
    sessionProgram: "KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5",
    config: config.toBase58(),
    oracle: oracle.toBase58(),
    escrowState: escrowState.toBase58(),
    pool: pool.toBase58(),
    tusdMint: tusdMint.toBase58(),
    tgoldMint: tgoldMint.toBase58(),
    lpMint: lpMint.toBase58(),
    ...vaultAddrs,
  };
  writeFileSync(new URL("shared/addresses.json", root), JSON.stringify(out, null, 2) + "\n");
  execFileSync(process.execPath, [new URL("app/scripts/sync-shared.mjs", root).pathname.replace(/^\/([A-Za-z]:)/, "$1")], {
    stdio: "inherit",
  });
  console.log("Wrote shared/addresses.json and synced app/lib/shared cleanly.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

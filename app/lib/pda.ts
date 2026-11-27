import "./polyfills";
import { PublicKey } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { CRANK_PROGRAM_ID, DELEGATION_PROGRAM_ID, PERMISSION_PROGRAM_ID, VRF_PROGRAM_ID } from "./chain";

export const VAULT_ROLE_VAULT_TUSD = 0;
export const VAULT_ROLE_VAULT_TGOLD = 1;
export const VAULT_ROLE_ESCROW_TUSD = 2;
export const VAULT_ROLE_ROUTER_TUSD = 3;
export const VAULT_ROLE_ROUTER_TGOLD = 4;
export const VAULT_ROLE_PRIZE_TUSD = 5;
export const VAULT_ROLE_POOL_TUSD = 6;
export const VAULT_ROLE_POOL_TGOLD = 7;
export const VAULT_ROLE_POOL_LP_LOCK = 8;

const u64le = (n: number | bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

export const pda = (seeds: (Buffer | Uint8Array)[], programId: PublicKey) =>
  PublicKey.findProgramAddressSync(seeds, programId)[0];

export const configPda = (pid: PublicKey) => pda([Buffer.from("config")], pid);
export const oraclePda = (pid: PublicKey) => pda([Buffer.from("oracle")], pid);
export const escrowStatePda = (pid: PublicKey) => pda([Buffer.from("escrow_state")], pid);
export const poolPda = (pid: PublicKey) => pda([Buffer.from("pool")], pid);
export const vaultAuthPda = (pid: PublicKey) => pda([Buffer.from("vault_auth")], pid);
export const escrowAuthPda = (pid: PublicKey) => pda([Buffer.from("escrow_auth")], pid);
export const routerAuthPda = (pid: PublicKey) => pda([Buffer.from("router_auth")], pid);
export const arenaAuthPda = (pid: PublicKey) => pda([Buffer.from("arena_auth")], pid);
export const poolAuthPda = (pid: PublicKey) => pda([Buffer.from("pool_auth")], pid);
export const faucetAuthPda = (pid: PublicKey) => pda([Buffer.from("faucet_auth")], pid);
export const tusdMintPda = (pid: PublicKey) => pda([Buffer.from("mint_tusd")], pid);
export const tgoldMintPda = (pid: PublicKey) => pda([Buffer.from("mint_tgold")], pid);
export const lpMintPda = (pid: PublicKey) => pda([Buffer.from("mint_tlp")], pid);
export const protocolVaultPda = (role: number, pid: PublicKey) => pda([Buffer.from("p_vault"), Buffer.from([role])], pid);
export const claimPda = (user: PublicKey, mint: PublicKey, pid: PublicKey) =>
  pda([Buffer.from("claim"), user.toBuffer(), mint.toBuffer()], pid);
export const ownerDecksPda = (owner: PublicKey, pid: PublicKey) =>
  pda([Buffer.from("owner_decks"), owner.toBuffer()], pid);
export const deckPda = (deckId: number | bigint, pid: PublicKey) =>
  pda([Buffer.from("deck"), u64le(deckId)], pid);
export const deckNftMintPda = (deckId: number | bigint, pid: PublicKey) =>
  pda([Buffer.from("deck_nft"), u64le(deckId)], pid);
export const playerPda = (owner: PublicKey, pid: PublicKey) =>
  pda([Buffer.from("player"), owner.toBuffer()], pid);
export const matchPda = (matchId: number | bigint, pid: PublicKey) =>
  pda([Buffer.from("match"), u64le(matchId)], pid);
export const secretPda = (matchId: number | bigint, pid: PublicKey) =>
  pda([Buffer.from("secret"), u64le(matchId)], pid);
export const permissionPda = (secret: PublicKey) =>
  pda([Buffer.from("permission:"), secret.toBuffer()], PERMISSION_PROGRAM_ID);
export const programIdentityPda = (pid: PublicKey) => pda([Buffer.from("identity")], pid);
export const crankSignerPda = (matchKey: PublicKey) =>
  pda([Buffer.from("crank-executor"), matchKey.toBuffer()], CRANK_PROGRAM_ID);
export const delegationPdas = (acct: PublicKey, ownerPid: PublicKey) => ({
  buffer: pda([Buffer.from("buffer"), acct.toBuffer()], ownerPid),
  delegationRecord: pda([Buffer.from("delegation"), acct.toBuffer()], DELEGATION_PROGRAM_ID),
  delegationMetadata: pda([Buffer.from("delegation-metadata"), acct.toBuffer()], DELEGATION_PROGRAM_ID),
});
export const ataAddress = (
  owner: PublicKey,
  mint: PublicKey,
  tokenProgram = TOKEN_PROGRAM_ID
) =>
  PublicKey.findProgramAddressSync(
    [owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID
  )[0];
export const token2022AtaAddress = (owner: PublicKey, mint: PublicKey) =>
  ataAddress(owner, mint, TOKEN_2022_PROGRAM_ID);
export { VRF_PROGRAM_ID };

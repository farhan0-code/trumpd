"use client";
import { useEffect } from "react";
import { PublicKey } from "@solana/web3.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { baseConnection } from "./chain";
import { PROGRAM_ID, getProgram } from "./contracts";
import { deckNftMintPda, deckPda, ownerDecksPda } from "./pda";
import { deckSvgDataUri } from "./deckArt";
import { useSolanaWallet } from "./wallet";

export type DeckView = {
  id: bigint;
  tier: number;
  asset: number;
  principal: bigint;
  valueUsd: bigint;
  retired: boolean;
  available: bigint;
  locked: bigint;
  seeded: bigint;
  activeMatch: bigint;
  nftMint: PublicKey;
  uri: string;
};

const lastGood = new Map<string, DeckView[]>();
let lastAddress: string | undefined;

export function useDecks() {
  const { address: live } = useSolanaWallet();
  if (live) lastAddress = live;
  const address = live ?? lastAddress;
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ["decks", address],
    enabled: Boolean(address),
    refetchInterval: 8000,
    queryFn: async (): Promise<DeckView[]> => {
      if (!address) return [];
      const owner = new PublicKey(address);
      const conn = baseConnection();
      const prog = getProgram(conn, owner);
      const ownerPda = ownerDecksPda(owner, PROGRAM_ID);
      const ownerInfo = await conn.getAccountInfo(ownerPda);
      const result: DeckView[] = [];
      const seen = new Set<string>();

      if (ownerInfo) {
        try {
          const od = await (prog.account as any).ownerDecks.fetch(ownerPda);
          const ids = (od.deckIds as any[]).map((x) => BigInt(x.toString())).filter((id) => id > 0n);
          for (const id of ids) {
            seen.add(id.toString());
            const dPda = deckPda(id, PROGRAM_ID);
            const raw = await (prog.account as any).deckAccount.fetchNullable(dPda);
            if (!raw) continue;
            const d: DeckView = {
              id,
              tier: Number(raw.tier),
              asset: Number(raw.asset),
              principal: BigInt(raw.principal.toString()),
              valueUsd: BigInt(raw.depositValueUsd.toString()),
              retired: Boolean(raw.retired),
              available: BigInt(raw.escrowBalance.toString()),
              locked: BigInt(raw.locked.toString()),
              seeded: BigInt(raw.seededTotal.toString()),
              activeMatch: BigInt(raw.activeMatch?.toString() ?? "0"),
              nftMint: new PublicKey(raw.nftMint ?? deckNftMintPda(id, PROGRAM_ID)),
              uri: "",
            };
            d.uri = deckSvgDataUri(d);
            result.push(d);
          }
        } catch {}
      }

      // Also scan retired historical decks via getProgramAccounts memcmp on DeckAccount.owner (offset 16: 8 disc + 8 deck_id).
      try {
        const allOwned = await (prog.account as any).deckAccount.all([
          { memcmp: { offset: 16, bytes: owner.toBase58() } },
        ]);
        for (const item of allOwned) {
          const raw = item.account;
          const id = BigInt(raw.deckId.toString());
          if (seen.has(id.toString())) continue;
          seen.add(id.toString());
          const d: DeckView = {
            id,
            tier: Number(raw.tier),
            asset: Number(raw.asset),
            principal: BigInt(raw.principal.toString()),
            valueUsd: BigInt(raw.depositValueUsd.toString()),
            retired: Boolean(raw.retired),
            available: BigInt(raw.escrowBalance.toString()),
            locked: BigInt(raw.locked.toString()),
            seeded: BigInt(raw.seededTotal.toString()),
            activeMatch: BigInt(raw.activeMatch?.toString() ?? "0"),
            nftMint: new PublicKey(raw.nftMint),
            uri: "",
          };
          d.uri = deckSvgDataUri(d);
          result.push(d);
        }
      } catch {}

      result.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return result;
    },
  });

  const cached = address ? lastGood.get(address) : undefined;
  const fresh = Boolean(address && query.isFetched && query.data !== undefined);
  useEffect(() => {
    if (address && fresh && query.data) lastGood.set(address, query.data);
  }, [address, fresh, query.data]);

  return {
    decks: fresh ? query.data! : cached ?? [],
    ready: fresh || Boolean(cached),
    refetch: () => qc.invalidateQueries({ queryKey: ["decks", address] }),
  };
}

export function svgFromUri(uri?: string): string | undefined {
  return uri || undefined;
}

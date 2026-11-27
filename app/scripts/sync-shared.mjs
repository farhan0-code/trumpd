// Copies shared/ artifacts into app/lib/shared (gitignored). Program IDs & IDL come only from shared/.
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";

const src = new URL("../../shared/", import.meta.url);
const dst = new URL("../lib/shared/", import.meta.url);
mkdirSync(dst, { recursive: true });

if (existsSync(new URL("idl.json", src))) {
  cpSync(new URL("idl.json", src), new URL("idl.json", dst));
} else {
  writeFileSync(new URL("idl.json", dst), "{}");
  console.warn("shared/idl.json missing, wrote empty");
}
cpSync(new URL("cards.json", src), new URL("cards.json", dst));
for (const f of ["addresses.json", "rate-sources.json", "liquidity-source.json"]) {
  const s = new URL(f, src);
  const d = new URL(f, dst);
  if (existsSync(s)) cpSync(s, d);
  else {
    writeFileSync(d, f === "rate-sources.json" ? "[]" : "{}");
    console.warn(`shared/${f} missing, wrote empty`);
  }
}

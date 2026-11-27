import Link from "next/link";
import { deployed } from "@/lib/contracts";
export function Gate({ children }: { children: React.ReactNode }) {
  if (!deployed) return <div className="card warn"><h2>The onchain arena is not connected yet</h2><p>This build includes practice battles, the card showcase, and free local packs. Wallet deposits and ranked matches activate once deployment addresses are configured.</p><Link className="btn" href="/">Back to arena</Link></div>;
  return <>{children}</>;
}

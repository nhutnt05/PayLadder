import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth";
import { Nav } from "@/components/nav";

// Owner console: behind the owner sign-in (local console mode or wallet sign-in, components/auth.tsx).
export default function OwnerLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      <Nav />
      <main className="mx-auto max-w-6xl px-4 pb-16 pt-8">{children}</main>
      <footer className="muted mx-auto max-w-6xl px-4 pb-8 text-xs">
        PayLadder pays local-currency obligations from a USD₮ wallet on Celo. Times in ICT (UTC+7), UTC underneath. Amounts are exact base units.
      </footer>
    </AuthGate>
  );
}

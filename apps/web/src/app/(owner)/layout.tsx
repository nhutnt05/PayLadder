import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth";
import { AppShell } from "@/components/nav";
import { WalletProvider } from "@/components/wallet";

// Owner console: behind the owner sign-in (local console mode or wallet sign-in, components/auth.tsx).
// WalletProvider holds the browser-wallet connection used to sign payments (components/wallet.tsx).
export default function OwnerLayout({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      <WalletProvider>
        <AppShell>{children}</AppShell>
      </WalletProvider>
    </AuthGate>
  );
}

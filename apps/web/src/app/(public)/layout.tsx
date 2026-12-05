import type { ReactNode } from "react";
import { PublicFooter, PublicHeader } from "@/components/public";

// Public pages: landing, testnet sandbox, receipts. No sign-in. The landing page lays out its own
// full-width sections; the sandbox and receipts use the narrow container in their own layouts.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <PublicHeader />
      <main className="flex-1">{children}</main>
      <PublicFooter />
    </div>
  );
}

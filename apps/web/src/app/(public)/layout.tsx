import type { ReactNode } from "react";
import { PublicFooter, PublicHeader } from "@/components/public";

// Public pages: landing, sandbox wizard, judges, Proof, receipts. No sign-in.
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-5xl px-4 pb-16 pt-6 sm:pt-10">{children}</main>
      <PublicFooter />
    </>
  );
}

import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth";
import { Nav } from "@/components/nav";
import { ToastProvider } from "@/components/ui";
import "./globals.css";

export const metadata: Metadata = {
  title: "PayLadder",
  description: "Owner console: recipients, obligations, approvals and the audit log.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <ToastProvider>
          <AuthGate>
            <Nav />
            <main className="mx-auto max-w-6xl px-4 pb-16 pt-8">{children}</main>
            <footer className="muted mx-auto max-w-6xl px-4 pb-8 text-xs">
              PayLadder pays local-currency obligations from a USD₮ wallet on Celo. Times in ICT (UTC+7), UTC underneath. Amounts are exact base units.
            </footer>
          </AuthGate>
        </ToastProvider>
      </body>
    </html>
  );
}

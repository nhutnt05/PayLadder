import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth";
import { Nav } from "@/components/nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "PayLadder",
  description: "Owner console: recipients, obligations, approvals and the audit log.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <AuthGate>
          <Nav />
          <main className="mx-auto max-w-6xl px-4 pb-16 pt-6">{children}</main>
        </AuthGate>
      </body>
    </html>
  );
}

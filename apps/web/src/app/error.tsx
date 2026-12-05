"use client";
// Last-resort screen for an unexpected error while rendering a page. Nothing is sent or changed here.
import Link from "next/link";
import { useEffect } from "react";
import { Logo } from "@/components/icons";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="max-w-md text-center">
        <Logo className="mx-auto h-12 w-12" />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-slate-900">Something went wrong</h1>
        <p className="mt-3 text-slate-600">This page hit an unexpected error. No payment was sent or changed. Try again, or go back to the dashboard.</p>
        {error.digest && <p className="mono mt-2 text-slate-400">Reference: {error.digest}</p>}
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <button className="btn-primary" onClick={reset}>
            Try again
          </button>
          <Link href="/dashboard" className="btn">
            Go to dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}

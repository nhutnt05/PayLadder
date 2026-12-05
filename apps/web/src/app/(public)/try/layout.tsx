import type { ReactNode } from "react";

export default function NarrowLayout({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-5xl px-4 pb-16 pt-6 sm:pt-10">{children}</div>;
}

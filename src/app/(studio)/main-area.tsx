"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** Pages get padding and a readable width; home (the gallery and chat box) uses the whole screen. */
export function MainArea({ children }: { children: ReactNode }) {
  if (usePathname() === "/") return <main className="flex min-w-0 flex-1">{children}</main>;
  return (
    <main className="min-w-0 flex-1 p-(--space-page) pt-14 md:px-8 md:py-8">
      <div className="mx-auto max-w-6xl">{children}</div>
    </main>
  );
}

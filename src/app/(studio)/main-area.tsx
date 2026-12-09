"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Pages get padding and a readable width, with the chat box docked under them; home (the gallery
 * and its own chat box) uses the whole screen.
 */
export function MainArea({ children, chat }: { children: ReactNode; chat: ReactNode }) {
  if (usePathname() === "/") return <main className="flex min-w-0 flex-1">{children}</main>;
  return (
    <main className="flex min-w-0 flex-1 flex-col p-(--space-page) pt-14 pb-3 md:px-8 md:pt-8">
      <div className="mx-auto w-full max-w-6xl flex-1">{children}</div>
      {chat}
    </main>
  );
}

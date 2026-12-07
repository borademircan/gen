"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CollapseButton } from "./collapse-button";

/** Remembers a collapsed menu, so the layout renders it collapsed with no flicker (read in layout.tsx). */
const NAV_COOKIE = "gen-nav";

/**
 * The main menu: a sidebar on wide screens that collapses to icons, a scrollable top bar on narrow
 * ones. Children mark parts to hide when collapsed with `md:group-data-[collapsed=true]:hidden`.
 */
export function StudioSidebar({ initialCollapsed, children }: { initialCollapsed: boolean; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${NAV_COOKIE}=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
  }

  return (
    <aside
      data-collapsed={collapsed}
      className={`group flex shrink-0 items-center gap-4 overflow-x-auto border-b border-white/10 bg-black/40 px-4 py-3 md:sticky md:top-0 md:h-screen md:flex-col md:items-stretch md:gap-6 md:overflow-y-auto md:border-r md:border-b-0 md:py-5 ${
        collapsed ? "md:w-16 md:px-2" : "md:w-60 md:px-3"
      }`}
    >
      <div className={`flex items-center gap-2 ${collapsed ? "md:flex-col" : "md:justify-between"}`}>
        <Link href="/" className="px-3 text-lg font-semibold tracking-tight md:group-data-[collapsed=true]:px-0">
          Gen
        </Link>
        <span className="hidden md:block">
          <CollapseButton open={!collapsed} side="left" label="menu" onClick={toggle} />
        </span>
      </div>
      {children}
    </aside>
  );
}

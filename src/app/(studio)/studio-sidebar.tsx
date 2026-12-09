"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { LogoMark } from "@/components/ui";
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
      className={`group flex shrink-0 items-center gap-4 overflow-x-auto border-b border-line bg-surface-1/85 px-4 py-3 backdrop-blur-xl md:sticky md:top-0 md:h-screen md:flex-col md:items-stretch md:gap-6 md:overflow-y-auto md:border-r md:border-b-0 md:py-5 ${
        collapsed ? "md:w-[72px] md:px-2.5" : "md:w-64 md:px-4"
      }`}
    >
      <div className={`flex items-center gap-2 ${collapsed ? "md:flex-col" : "md:justify-between"}`}>
        <Link href="/" aria-label="Gen home" className="flex items-center gap-2.5 px-1 md:group-data-[collapsed=true]:px-0">
          <LogoMark className="size-8" />
          <span className="text-title leading-none font-semibold tracking-tight text-ink md:group-data-[collapsed=true]:hidden">Gen</span>
        </Link>
        <span className="hidden md:block">
          <CollapseButton open={!collapsed} side="left" label="menu" onClick={toggle} />
        </span>
      </div>
      {children}
    </aside>
  );
}

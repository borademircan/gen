"use client";

import Link from "next/link";
import { useState, type FocusEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/ui";

type NavItem = { href: string; label: string; icon: IconName };

const GROUPS: { title: string | null; items: NavItem[] }[] = [
  { title: null, items: [{ href: "/", label: "Home", icon: "home" }] },
  {
    title: "Create",
    items: [
      { href: "/image", label: "Image", icon: "image" },
      { href: "/edit", label: "Edit", icon: "edit" },
      { href: "/video", label: "Video", icon: "video" },
      { href: "/voice", label: "Voice", icon: "voice" },
      { href: "/music", label: "Music", icon: "music" },
      { href: "/3d", label: "3D", icon: "model" },
      { href: "/pages", label: "Pages", icon: "browser" },
      { href: "/apps", label: "Apps", icon: "apps" },
      { href: "/canvas", label: "Canvas", icon: "canvas" },
      { href: "/studio", label: "Studio", icon: "studio" },
      { href: "/characters", label: "Characters", icon: "user" },
      { href: "/talk", label: "Talk", icon: "talk" },
      { href: "/avatars", label: "Avatars", icon: "avatar" },
    ],
  },
  {
    title: "Manage",
    items: [
      { href: "/spend", label: "Spend", icon: "spend" },
      { href: "/keys", label: "Keys", icon: "keys" },
    ],
  },
];

type Tip = { label: string; top: number; left: number };

export function NavLinks() {
  const path = usePathname();
  // The collapsed menu shows only icons, so each one names itself on hover or focus. The tip is
  // drawn on <body>: the menu scrolls and blurs its backdrop, which would clip it in place.
  const [tip, setTip] = useState<Tip | null>(null);

  function show(e: MouseEvent<HTMLAnchorElement> | FocusEvent<HTMLAnchorElement>, label: string) {
    const el = e.currentTarget;
    if (el.closest("[data-collapsed]")?.getAttribute("data-collapsed") !== "true" || window.innerWidth < 768) return;
    const r = el.getBoundingClientRect();
    setTip({ label, top: r.top + r.height / 2, left: r.right + 10 });
  }
  const hide = () => setTip(null);

  return (
    <nav aria-label="Main" className="flex gap-1 md:flex-col md:gap-5">
      {GROUPS.map((g) => (
        <div key={g.title ?? "top"} className="flex gap-1 md:flex-col md:gap-0.5">
          {g.title && <p className="hidden px-3 pb-1.5 text-micro font-medium tracking-wider text-ink-faint uppercase md:block md:group-data-[collapsed=true]:hidden">{g.title}</p>}
          {g.items.map((l) => {
            const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                onMouseEnter={(e) => show(e, l.label)}
                onMouseLeave={hide}
                onFocus={(e) => show(e, l.label)}
                onBlur={hide}
                onClick={hide}
                className={`relative flex items-center gap-3 rounded-control px-3 py-2 text-body whitespace-nowrap transition-colors duration-(--dur-fast) md:group-data-[collapsed=true]:justify-center md:group-data-[collapsed=true]:px-0 ${
                  active ? "bg-white/[0.08] text-ink shadow-card" : "text-ink-muted hover:bg-white/[0.05] hover:text-ink"
                }`}
              >
                {active && <span aria-hidden="true" className="absolute top-2 bottom-2 left-0 hidden w-0.5 rounded-full bg-accent-strong md:block md:group-data-[collapsed=true]:hidden" />}
                <Icon name={l.icon} className="size-[18px]" tone={active ? "gradient" : "current"} />
                <span className="md:group-data-[collapsed=true]:sr-only">{l.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
      {tip &&
        createPortal(
          <span
            role="tooltip"
            style={{ top: tip.top, left: tip.left }}
            className="pointer-events-none fixed z-[70] -translate-y-1/2 animate-[nav-tip_var(--dur-fast)_ease-out] rounded-chip bg-ink-soft px-2 py-[3px] text-micro font-medium whitespace-nowrap text-canvas shadow-[0_6px_18px_-6px_rgb(0_0_0/0.6)]"
          >
            {tip.label}
          </span>,
          document.body,
        )}
    </nav>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type NavItem = { href: string; label: string; icon: string };

// 24×24 stroke icons (simple outlines).
const ICONS = {
  image: "M4 5h16v14H4z M4 15l4-4 4 4 3-3 5 5 M15.5 9.5a1 1 0 1 0 0-.01",
  edit: "M4 20h4L19 9l-4-4L4 16z M14 6l4 4",
  video: "M3 6h12v12H3z M15 10l6-3v10l-6-3",
  voice: "M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0 M12 18v3",
  music: "M9 18V5l12-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  character: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6",
  library: "M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z",
  spend: "M12 3v18 M16 7.5c0-1.9-1.8-3-4-3s-4 1.1-4 3 1.8 2.6 4 3 4 1.1 4 3-1.8 3-4 3-4-1.1-4-3",
  keys: "M14.5 9.5a4 4 0 1 0-1.4 3.1L20 19.5 M17 16.5l2-2",
  talk: "M4 5h16v11H9l-5 4z M8 10h8 M8 13h5",
  apps: "M13 3 5 14h6l-1 7 8-11h-6z",
  avatar: "M4 4h16v16H4z M12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M7 20c.8-2.5 2.7-4 5-4s4.2 1.5 5 4",
  canvas: "M3 5h6v5H3z M15 4h6v5h-6z M15 15h6v5h-6z M9 7.5h3v9h3 M12 6.5h3",
  studio: "M3 6h18v12H3z M3 10h18 M8 6v4 M13 6v4 M10 13v3l3-1.5z",
};

const GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Create",
    items: [
      { href: "/", label: "Image", icon: ICONS.image },
      { href: "/edit", label: "Edit", icon: ICONS.edit },
      { href: "/video", label: "Video", icon: ICONS.video },
      { href: "/voice", label: "Voice", icon: ICONS.voice },
      { href: "/music", label: "Music", icon: ICONS.music },
      { href: "/apps", label: "Apps", icon: ICONS.apps },
      { href: "/canvas", label: "Canvas", icon: ICONS.canvas },
      { href: "/studio", label: "Studio", icon: ICONS.studio },
      { href: "/characters", label: "Characters", icon: ICONS.character },
      { href: "/talk", label: "Talk", icon: ICONS.talk },
      { href: "/avatars", label: "Avatars", icon: ICONS.avatar },
    ],
  },
  {
    title: "Manage",
    items: [
      { href: "/library", label: "Library", icon: ICONS.library },
      { href: "/spend", label: "Spend", icon: ICONS.spend },
      { href: "/keys", label: "Keys", icon: ICONS.keys },
    ],
  },
];

export function NavLinks() {
  const path = usePathname();
  const groups = GROUPS;

  return (
    <nav aria-label="Main" className="flex gap-1 md:flex-col md:gap-5">
      {groups.map((g) => (
        <div key={g.title} className="flex gap-1 md:flex-col">
          <p className="hidden px-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-white/40 md:block md:group-data-[collapsed=true]:hidden">{g.title}</p>
          {g.items.map((l) => {
            const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                title={l.label}
                className={`flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm md:group-data-[collapsed=true]:justify-center md:group-data-[collapsed=true]:px-0 md:group-data-[collapsed=true]:py-2 ${
                  active ? "bg-white/15 text-white" : "text-white/60 hover:bg-white/10 hover:text-white"
                }`}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
                  <path d={l.icon} />
                </svg>
                <span className="md:group-data-[collapsed=true]:sr-only">{l.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

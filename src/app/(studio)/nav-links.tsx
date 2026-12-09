"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/ui";

type NavItem = { href: string; label: string; icon: IconName };

const GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Create",
    items: [
      { href: "/", label: "Image", icon: "image" },
      { href: "/edit", label: "Edit", icon: "edit" },
      { href: "/video", label: "Video", icon: "video" },
      { href: "/voice", label: "Voice", icon: "voice" },
      { href: "/music", label: "Music", icon: "music" },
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
      { href: "/library", label: "Library", icon: "assets" },
      { href: "/spend", label: "Spend", icon: "spend" },
      { href: "/keys", label: "Keys", icon: "keys" },
    ],
  },
];

export function NavLinks() {
  const path = usePathname();

  return (
    <nav aria-label="Main" className="flex gap-1 md:flex-col md:gap-5">
      {GROUPS.map((g) => (
        <div key={g.title} className="flex gap-1 md:flex-col md:gap-0.5">
          <p className="hidden px-3 pb-1.5 text-micro font-medium tracking-wider text-ink-faint uppercase md:block md:group-data-[collapsed=true]:hidden">{g.title}</p>
          {g.items.map((l) => {
            const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                title={l.label}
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
    </nav>
  );
}

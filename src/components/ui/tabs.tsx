import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { Icon, type IconName } from "./icon";

export type TabItem<V extends string = string> = { value: V; label: ReactNode; icon?: IconName; href?: string; disabled?: boolean };

type TabsProps<V extends string> = {
  items: TabItem<V>[];
  value: V;
  /** For button tabs. Items with an href render as links instead (page navigation). */
  onChange?: (value: V) => void;
  label: string;
  className?: string;
};

function TabStrip<V extends string>({ items, value, onChange, label, className, size }: TabsProps<V> & { size: "lg" | "sm" }) {
  const box = size === "lg" ? "gap-1 p-1 rounded-full glass-1" : "gap-0.5 p-0.5 rounded-control bg-surface-1 border border-line";
  const tab = size === "lg" ? "h-9 px-4 text-body rounded-full gap-2" : "h-7 px-3 text-caption rounded-[10px] gap-1.5";
  const navigates = items.some((i) => i.href);
  return (
    <div role={navigates ? undefined : "tablist"} aria-label={label} className={cn("inline-flex max-w-full items-center overflow-x-auto", box, className)}>
      {items.map((it) => {
        const active = it.value === value;
        const look = cn(
          "inline-flex shrink-0 items-center font-medium whitespace-nowrap transition-colors duration-(--dur-fast) disabled:opacity-40",
          tab,
          active ? (size === "lg" ? "bg-ink text-canvas shadow-card" : "bg-surface-4 text-ink shadow-card") : "text-ink-muted hover:text-ink",
        );
        const body = (
          <>
            {it.icon && <Icon name={it.icon} className={size === "lg" ? "size-4" : "size-3.5"} />}
            {it.label}
          </>
        );
        return it.href ? (
          <Link key={it.value} href={it.href} aria-current={active ? "page" : undefined} className={look}>
            {body}
          </Link>
        ) : (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={it.disabled}
            onClick={onChange ? () => onChange(it.value) : undefined}
            className={look}
          >
            {body}
          </button>
        );
      })}
    </div>
  );
}

/** Top-level tabs: a glass capsule with a white pill on the active tab (Home · Exploration · Playlist). */
export function Tabs<V extends string>(props: TabsProps<V>) {
  return <TabStrip {...props} size="lg" />;
}

/** Sub-tabs: a compact segmented control inside a card ("This computer | Server or Docker"). */
export function SubTabs<V extends string>(props: TabsProps<V>) {
  return <TabStrip {...props} size="sm" />;
}

"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/components/ui";

export type MenuItem =
  | { heading: string }
  | { key: string; label: string; icon?: ReactNode; note?: string; active?: boolean; onSelect: () => void };

/**
 * A small pop-up list anchored to a button. Drawn on <body> (fixed), so scrolling rows such as
 * the settings line don't clip it. Opens above the anchor (`up`) or below it.
 */
export function Menu({
  anchor,
  items,
  title,
  dir = "up",
  onClose,
  children,
}: {
  anchor: HTMLElement;
  items?: MenuItem[];
  title?: string;
  dir?: "up" | "down";
  onClose: () => void;
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const w = box.current?.offsetWidth ?? 200;
    const left = Math.max(8, Math.min(r.left - 4, window.innerWidth - w - 8));
     
    setPos(dir === "up" ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
  }, [anchor, dir]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node) || anchor.contains(e.target as Node)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        anchor.focus();
      }
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key);
    };
  }, [anchor, onClose]);

  useEffect(() => {
    box.current?.querySelector<HTMLElement>("[aria-selected=true], [role=option]")?.focus();
  }, [pos]);

  return createPortal(
    <div
      ref={box}
      role="listbox"
      aria-label={title}
      style={{ left: pos?.left ?? -9999, top: pos?.top, bottom: pos?.bottom }}
      className="fixed z-[80] max-h-[60vh] min-w-44 overflow-y-auto rounded-card border border-line-strong bg-surface-2 p-1 text-caption text-ink shadow-float [scrollbar-width:none]"
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const opts = [...(box.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
        const i = opts.indexOf(document.activeElement as HTMLElement);
        opts[(i + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length]?.focus();
      }}
    >
      {title && <p className="px-2 pt-1 pb-1.5 text-micro text-ink-faint">{title}</p>}
      {items?.map((it, i) =>
        "heading" in it ? (
          <p key={`h${i}`} role="presentation" className="mt-1 border-t border-line px-2 pt-2 pb-1 text-micro text-ink-faint">
            {it.heading}
          </p>
        ) : (
          <button
            key={it.key}
            type="button"
            role="option"
            aria-selected={Boolean(it.active)}
            onClick={() => {
              it.onSelect();
              onClose();
            }}
            className={cn(
              "flex w-full items-center justify-between gap-4 rounded-control px-2 py-1.5 text-left whitespace-nowrap outline-none hover:bg-surface-3 focus-visible:bg-surface-3",
              it.active && "bg-surface-3",
            )}
          >
            <span className="flex items-center gap-2">
              {it.icon}
              {it.label}
            </span>
            <span className="flex items-center gap-1.5 text-ink-faint">
              {it.note}
              {it.active && <span aria-hidden="true" className="text-brand-mist">✓</span>}
            </span>
          </button>
        ),
      )}
      {children}
    </div>,
    document.body,
  );
}

/** Opens a Menu for whichever button was clicked; `menu` is the open one's key. */
export function useMenu() {
  const [open, setOpen] = useState<{ key: string; el: HTMLElement } | null>(null);
  return {
    open,
    toggle: (key: string, el: HTMLElement) => setOpen((o) => (o?.key === key ? null : { key, el })),
    close: () => setOpen(null),
  };
}

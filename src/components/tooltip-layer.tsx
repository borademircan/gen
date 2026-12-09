"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

type Tip = { text: string; x: number; y: number; below: boolean; align: "center" | "end" | "start" };

const GAP = 8;
const EDGE = 8;

/** Where a tooltip for `el` goes: data-tip-pos (top | bottom | end | right), flipped to fit on screen. */
function place(el: HTMLElement): Tip | null {
  const text = el.dataset.tip;
  if (!text) return null;
  const r = el.getBoundingClientRect();
  const pos = el.dataset.tipPos ?? "top";
  if (pos === "right") return { text, x: r.right + GAP, y: r.top + r.height / 2, below: false, align: "start" };
  // Above unless asked for below, or there's no room above.
  const below = pos === "bottom" ? window.innerHeight - r.bottom > 36 : r.top < 36;
  const y = below ? r.bottom + GAP : r.top - GAP;
  if (pos === "end") return { text, x: r.right, y, below, align: "end" };
  return { text, x: r.left + r.width / 2, y, below, align: "center" };
}

/** Keeps a drawn tooltip inside the window, nudging it sideways if it overflows. */
function fit(box: HTMLDivElement | null) {
  if (!box) return;
  box.style.marginLeft = "0px";
  const r = box.getBoundingClientRect();
  const shift = r.left < EDGE ? EDGE - r.left : r.right > window.innerWidth - EDGE ? window.innerWidth - EDGE - r.right : 0;
  box.style.marginLeft = `${shift}px`;
}

/**
 * Tooltips for every element with data-tip, drawn in one layer above the whole page, so cards,
 * panels and scroll areas can't cover or clip them.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    const show = (el: HTMLElement | null) => {
      current = el;
      setTip(el ? place(el) : null);
    };
    const over = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>("[data-tip]") ?? null;
      if (el !== current) show(el);
    };
    const focus = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.matches?.("[data-tip]:focus-visible")) show(el);
    };
    const hide = () => show(null);
    const out = (e: PointerEvent) => {
      if (current && !(e.relatedTarget instanceof Node && current.contains(e.relatedTarget))) hide();
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", out);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", out);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);

  if (!tip) return null;
  const tx = tip.align === "center" ? "-50%" : tip.align === "end" ? "-100%" : "0";
  const ty = tip.align === "start" ? "-50%" : tip.below ? "0" : "-100%";
  return createPortal(
    <div
      key={`${tip.text}|${tip.x}|${tip.y}`}
      ref={fit}
      role="tooltip"
      className="pointer-events-none fixed z-[1000] whitespace-nowrap rounded-chip bg-[#e4e4ea] px-2 py-[3px] text-micro font-medium text-[#0b0b0f] shadow-[0_6px_18px_-6px_rgb(0_0_0/0.6)]"
      style={{ left: tip.x, top: tip.y, transform: `translate(${tx}, ${ty})` }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}

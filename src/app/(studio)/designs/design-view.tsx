"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { designBody, designCss, type Canvas } from "@/lib/design-doc";

/**
 * One page of a design drawn live, at `scale`, with the same markup the export uses. It sits in a shadow root
 * so the app's own styles can't change how it looks. `onDrawn` gets the root after each redraw,
 * for measuring layers.
 */
export function DesignView({
  doc,
  images,
  scale,
  onDrawn,
  className,
}: {
  doc: Canvas;
  /** Asset id → URL. */
  images: Record<string, string>;
  scale: number;
  onDrawn?: (root: ShadowRoot) => void;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const drawn = useRef(onDrawn);
  useEffect(() => {
    drawn.current = onDrawn;
  });

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    root.innerHTML = `<style>:host{all:initial;display:block}${designCss(doc)}</style>${designBody(doc, (id) => images[id])}`;
    drawn.current?.(root);
    // Text is measured again once web fonts and images have loaded.
    const again = () => drawn.current?.(root);
    document.fonts?.ready.then(again).catch(() => {});
    root.querySelectorAll("img").forEach((img) => img.complete || img.addEventListener("load", again, { once: true }));
  }, [doc, images]);

  return (
    <div className={className} style={{ width: doc.width * scale, height: doc.height * scale, overflow: "hidden" }}>
      <div ref={host} style={{ width: doc.width, height: doc.height, transform: `scale(${scale})`, transformOrigin: "0 0" }} />
    </div>
  );
}

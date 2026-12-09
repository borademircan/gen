"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui";

/** A long prompt shows its first few lines, with Show more / Show less when it's cut off. */
export function ClampedPrompt({ text, lines = 4 }: { text: string; lines?: number }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setLong(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);

  return (
    <div>
      <p
        ref={ref}
        className="text-lead leading-relaxed whitespace-pre-line text-ink"
        style={open ? undefined : { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines, overflow: "hidden" }}
      >
        {text}
      </p>
      {(long || open) && (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="mt-1.5 inline-flex items-center gap-1 text-caption font-medium text-accent-strong hover:text-ink"
        >
          {open ? "Show less" : "Show more"}
          <Icon name="right" className={`size-3.5 transition-transform duration-(--dur-fast) ${open ? "-rotate-90" : "rotate-90"}`} />
        </button>
      )}
    </div>
  );
}

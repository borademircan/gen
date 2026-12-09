"use client";

/**
 * The collapse / expand toggle for a side panel: a panel icon with its edge on the panel's side.
 * `side` is where the panel sits (left menu, right sidebar).
 */
export function CollapseButton({ open, side, label, onClick }: { open: boolean; side: "left" | "right"; label: string; onClick: () => void }) {
  const edge = side === "left" ? 9 : 15;
  // Chevron points the way the panel will move: inward to collapse, outward to expand.
  const toLeft = (side === "left") === open;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${open ? "Collapse" : "Expand"} ${label}`}
      aria-expanded={open}
      data-tip={`${open ? "Collapse" : "Expand"} ${label}`}
      data-tip-pos="bottom"
      className="flex size-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-white/8 hover:text-ink"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
        <path d={`M${edge} 4.5v15`} />
        <path d={toLeft ? (side === "left" ? "M15.5 10l-2 2 2 2" : "M12 10l-2 2 2 2") : side === "left" ? "M13.5 10l2 2-2 2" : "M10 10l2 2-2 2"} />
      </svg>
    </button>
  );
}

"use client";

import { IconButton } from "@/components/ui";
import { addToCompare, MAX_COMPARE, removeFromCompare, useCompare, type CompareEntry } from "./compare-store";

/** Adds a generation's images and videos to the compare list, or takes them off again. */
export function CompareButton({ entries, size = "sm", variant = "glass", tip = "bottom" }: { entries: CompareEntry[]; size?: "sm" | "md"; variant?: "glass" | "ghost"; tip?: "bottom" | "top" | "end" }) {
  const list = useCompare();
  if (entries.length === 0) return null;
  const ids = entries.map((e) => e.assetId);
  const added = ids.every((id) => list.some((e) => e.assetId === id));
  const full = !added && list.length + entries.filter((e) => !list.some((l) => l.assetId === e.assetId)).length > MAX_COMPARE;
  return (
    <IconButton
      icon={added ? "check" : "layers"}
      label={added ? "In compare (click to take out)" : full ? `Compare holds ${MAX_COMPARE}; take some out first` : "Add to compare"}
      size={size}
      variant={added ? "primary" : variant}
      tip={tip}
      disabled={full}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (added) removeFromCompare(ids);
        else addToCompare(entries);
      }}
    />
  );
}

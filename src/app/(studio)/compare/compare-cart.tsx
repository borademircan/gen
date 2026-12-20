"use client";

import { EmptyState } from "@/components/ui";
import { clearCompare, removeFromCompare, useCompare } from "./compare-store";
import { CompareView, type CompareItem } from "./compare-view";

/** /compare without a link: the images and videos added with "Add to compare" in this browser. */
export function CompareCart() {
  const list = useCompare();
  if (list.length === 0) {
    return (
      <EmptyState icon="layers" title="Nothing to compare yet.">
        Use the Add to compare button on any image or video, then come back here.
      </EmptyState>
    );
  }
  const seen = new Map<string, number>();
  const items: CompareItem[] = list.map((e) => {
    // Names pick what's shown, so two with the same prompt get numbers.
    const n = (seen.get(e.label) ?? 0) + 1;
    seen.set(e.label, n);
    return { key: e.assetId, type: e.type, generationId: e.generationId, url: e.url, width: e.width, height: e.height, group: "", name: n > 1 ? `${e.label} #${n}` : e.label };
  });
  return (
    <CompareView
      items={items}
      onRemove={(key) => removeFromCompare([key])}
      onClear={() => {
        if (window.confirm(`Take all ${list.length} out of compare? They stay in the library.`)) clearCompare();
      }}
    />
  );
}

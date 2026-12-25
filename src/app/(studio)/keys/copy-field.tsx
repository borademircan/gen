"use client";

import { useState } from "react";
import { IconButton } from "@/components/ui";

/** A value to paste somewhere else, with a button that copies it. */
export function CopyField({ value, label, primary }: { value: string; label: string; primary?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  return (
    <div className="flex items-center gap-2">
      <code title={value} className="min-w-0 flex-1 truncate rounded-control border border-line bg-surface-1 px-3 py-2 font-mono text-caption text-ink">
        {value}
      </code>
      <IconButton icon={copied ? "check" : "copy"} label={copied ? "Copied" : label} variant={primary ? "primary" : "glass"} tip="end" onClick={copy} />
    </div>
  );
}

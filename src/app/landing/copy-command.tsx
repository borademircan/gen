"use client";

import { useState } from "react";
import { Icon } from "@/components/ui";

/** A one-line shell command with a Copy button that shows "Copied" for a moment. */
export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      // Older browsers or no permission: select the text so Cmd/Ctrl+C works.
      const code = document.getElementById("install-command");
      if (code) window.getSelection()?.selectAllChildren(code);
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="flex items-center gap-2 rounded-card border border-line bg-surface-1 py-2 pr-2 pl-5">
      <span aria-hidden="true" className="font-mono text-caption text-brand-mist select-none">
        $
      </span>
      <code id="install-command" className="min-w-0 flex-1 overflow-x-auto py-2 font-mono text-caption leading-6 whitespace-nowrap text-ink-soft">
        {command}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : "Copy the install command"}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-control border border-line bg-surface-2 px-3 py-1.5 text-caption font-medium text-ink-muted transition-colors duration-(--dur-fast) hover:border-line-strong hover:text-ink"
      >
        <Icon name={copied ? "check" : "copy"} className="size-3.5" />
        <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
      </button>
    </div>
  );
}

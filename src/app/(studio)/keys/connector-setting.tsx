"use client";

import { useActionState, useState } from "react";
import { IconButton, Input, Notice, Panel } from "@/components/ui";
import type { ConnectorKeyView } from "@/lib/connector-keys";
import { createConnectorKeyAction, revokeConnectorKeyAction, type NewKeyState } from "./connector-actions";

/** Settings: connect Gen to Claude (claude.ai and the Claude apps) as a custom connector. */
export function ConnectorSetting({ url, keys, canEdit }: { url: string; keys: ConnectorKeyView[]; canEdit: boolean }) {
  const [state, create, creating] = useActionState<NewKeyState, FormData>(createConnectorKeyAction, {});
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (what: string, text: string) =>
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    });

  return (
    <Panel title="Connector for ChatGPT and Claude" bodyClassName="space-y-4 pt-2 text-body">
      <p className="text-ink-muted">
        Use Gen from ChatGPT or Claude, on the web and in their mobile apps. Add a custom connector there with the address below and choose OAuth: you&apos;ll
        sign in to Gen and press Allow. (Claude can also use an API key made here.) Connected apps can look things up and make changes; paid jobs only start
        when you press Approve on the link they give you. Connected apps and keys are listed below; remove one to cut its access.
      </p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-control border border-line bg-surface-2/60 px-3 py-2 font-mono text-caption text-ink">{url}</code>
        <IconButton icon={copied === "url" ? "check" : "copy"} label={copied === "url" ? "Copied" : "Copy the address"} tip="end" onClick={() => copy("url", url)} />
      </div>

      {state.key && (
        <div className="space-y-2">
          <Notice tone="success">Your new key. Copy it now: it won&apos;t be shown again.</Notice>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-control border border-line bg-surface-2/60 px-3 py-2 font-mono text-caption text-ink">{state.key}</code>
            <IconButton icon={copied === "key" ? "check" : "copy"} label={copied === "key" ? "Copied" : "Copy the key"} tip="end" variant="primary" onClick={() => copy("key", state.key!)} />
          </div>
        </div>
      )}
      {state.error && <Notice tone="danger">{state.error}</Notice>}

      {keys.length > 0 && (
        <ul className="divide-y divide-line">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="text-ink">{k.name}</span>{" "}
                <span className="text-caption text-ink-muted">
                  · ends in <code className="font-mono text-ink">{k.last4}</code> · {k.lastUsedAt ? `last used ${new Date(k.lastUsedAt).toLocaleString()}` : "not used yet"}
                </span>
              </span>
              <form action={revokeConnectorKeyAction}>
                <input type="hidden" name="id" value={k.id} />
                <IconButton type="submit" icon="trash" label="Remove this key (Claude loses access with it)" variant="danger" tip="end" />
              </form>
            </li>
          ))}
        </ul>
      )}

      {canEdit ? (
        <form action={create} className="flex items-center gap-2">
          <Input name="name" placeholder="Name it, e.g. My phone" aria-label="Key name" maxLength={60} className="min-w-0 flex-1" />
          <IconButton type="submit" icon="plus" label="Make a key" variant="primary" tip="end" disabled={creating} />
        </form>
      ) : (
        <p className="text-caption text-ink-muted">To make a key, sign in again with the link at the top of this page.</p>
      )}
    </Panel>
  );
}

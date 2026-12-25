"use client";

import { useActionState } from "react";
import { IconButton, Input, Notice, Panel } from "@/components/ui";
import type { ConnectorKeyView } from "@/lib/connector-keys";
import { SubmitButton } from "../../setup/submit-button";
import { createConnectorKeyAction, revokeConnectorKeyAction, type NewKeyState } from "./connector-actions";
import { CopyField } from "./copy-field";
import { when } from "./settings";

/** Settings: connect Gen to ChatGPT and Claude (on the web and in their apps) as a custom connector. */
export function ConnectorSetting({ url, keys, canEdit }: { url: string; keys: ConnectorKeyView[]; canEdit: boolean }) {
  const [state, create] = useActionState<NewKeyState, FormData>(createConnectorKeyAction, {});
  return (
    <div className="space-y-4">
      <Panel title="Connector for ChatGPT and Claude" subtitle="Use Gen from ChatGPT or Claude, on the web and in their mobile apps." bodyClassName="space-y-4 text-body">
        <CopyField value={url} label="Copy the address" primary />
        <ol className="list-decimal space-y-1 pl-5 text-ink-soft marker:text-ink-muted">
          <li>In ChatGPT or Claude, add a custom connector with this address and choose OAuth.</li>
          <li>Sign in to Gen and press Allow. (Claude can also use an API key made below.)</li>
        </ol>
        <p className="text-caption text-ink-muted">Connected apps can look things up and make changes. Paid jobs only start when you press Approve on the link they give you.</p>
      </Panel>

      <Panel title="Connected apps and keys" subtitle="Remove one to cut its access." bodyClassName="space-y-4 text-body">
        {state.key && (
          <div className="space-y-2">
            <Notice tone="success">Your new key. Copy it now: it won&apos;t be shown again.</Notice>
            <CopyField value={state.key} label="Copy the key" primary />
          </div>
        )}
        {state.error && <Notice tone="danger">{state.error}</Notice>}

        {keys.length > 0 ? (
          <ul className="divide-y divide-line">
            {keys.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-ink">{k.name}</span>
                  <span className="block text-caption text-ink-muted">
                    <code className="font-mono">…{k.last4}</code> · {k.lastUsedAt ? `last used ${when(k.lastUsedAt)}` : "not used yet"} · added {when(k.createdAt).slice(0, 10)}
                  </span>
                </span>
                <form action={revokeConnectorKeyAction}>
                  <input type="hidden" name="id" value={k.id} />
                  <IconButton type="submit" icon="trash" label={`Remove ${k.name} (it loses access)`} variant="ghost" size="sm" tip="end" />
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted">Nothing is connected yet.</p>
        )}

        {canEdit ? (
          <form action={create} className="flex items-center gap-2 border-t border-line pt-4">
            <Input name="name" placeholder="Name it, e.g. My phone" aria-label="Key name" maxLength={60} className="min-w-0 flex-1" />
            <SubmitButton pendingText="Making…">Make a key</SubmitButton>
          </form>
        ) : (
          <p className="border-t border-line pt-4 text-caption text-ink-muted">To make a key, sign in again with the button at the top of this page.</p>
        )}
      </Panel>
    </div>
  );
}

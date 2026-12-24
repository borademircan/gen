"use client";

import { useState } from "react";
import { IconButton, Panel, buttonClass } from "@/components/ui";
import { SOCIAL, type AccountPlatform, type AccountView } from "@/lib/social/shared";
import { disconnectAccountAction } from "./actions";

/** The Instagram accounts, Facebook Pages, LinkedIn profiles and YouTube channels episodes are posted to. */
export function PostingAccounts({ accounts, apps, canEncrypt }: { accounts: AccountView[]; apps: { platform: AccountPlatform; ready: boolean; redirect: string }[]; canEncrypt: boolean }) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(text);
      setTimeout(() => setCopied(null), 1500);
    });
  return (
    <div id="posting" className="scroll-mt-4">
      <Panel title="Posting accounts" bodyClassName="space-y-4 pt-2 text-body">
        <p className="text-ink-muted">
          Where episodes can be posted from their Publishing section. Each needs your own app (Instagram and Facebook: developers.facebook.com;
          LinkedIn: linkedin.com/developers; YouTube: console.cloud.google.com), with its ID and secret saved below and this redirect address added to it.
        </p>
        <ul className="divide-y divide-line">
          {apps.map(({ platform, ready, redirect }) => {
            const own = accounts.filter((a) => a.platform === platform);
            const { label } = SOCIAL[platform];
            return (
              <li key={platform} className="space-y-2 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium text-ink">{label}</span>
                  {ready && canEncrypt ? (
                    // A plain link: it leaves for the platform.
                    <a href={`/api/social/${platform}/connect`} className={buttonClass({ variant: own.length ? "glass" : "primary", size: "sm" })}>
                      {own.length ? "Connect again" : "Connect"}
                    </a>
                  ) : (
                    <span className="text-caption text-ink-muted">{canEncrypt ? `Save the ${label} app below first` : "Needs KEYS_ENCRYPTION_KEY"}</span>
                  )}
                </div>
                {own.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-3">
                    <span className={a.needsReconnect ? "text-warning" : "text-success"}>
                      {a.name}
                      {a.needsReconnect ? " · sign-in ended, connect again" : a.endsAt && ` · connect again by ${a.endsAt.slice(0, 10)}`}
                    </span>
                    <form
                      action={disconnectAccountAction}
                      onSubmit={(e) => {
                        if (!confirm(`Disconnect ${a.name}? Posts scheduled on it are cancelled.`)) e.preventDefault();
                      }}
                    >
                      <input type="hidden" name="id" value={a.id} />
                      <IconButton type="submit" icon="trash" label={`Disconnect ${a.name}`} variant="danger" size="sm" tip="end" />
                    </form>
                  </div>
                ))}
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate font-mono text-caption text-ink-muted">{redirect}</code>
                  <IconButton icon={copied === redirect ? "check" : "copy"} label={copied === redirect ? "Copied" : `Copy the ${label} redirect address`} size="sm" variant="ghost" tip="end" onClick={() => copy(redirect)} />
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}

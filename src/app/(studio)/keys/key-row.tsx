import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, buttonClass, Icon, IconButton, Input } from "@/components/ui";
import type { SecretStatus } from "@/lib/secrets";
import type { AppSettings } from "@/lib/setup";
import { SubmitButton } from "../../setup/submit-button";
import { removeKeyAction, saveKeyAction, sendKeysSignInLinkAction } from "./actions";
import { helpParts, keyState, tabOfKey, when, type SettingsTab } from "./settings";

export type Access = { canEncrypt: boolean; recent: boolean };

/** The button that unlocks changes: a fresh sign-in link that comes back to this tab. */
export function SignInAgain({ tab, variant = "primary" }: { tab: SettingsTab; variant?: "primary" | "outline" }) {
  return (
    <form action={sendKeysSignInLinkAction}>
      <input type="hidden" name="tab" value={tab} />
      <SubmitButton pendingText="Sending…" className={buttonClass({ variant, size: "sm" })}>
        Email me a sign-in link
      </SubmitButton>
    </form>
  );
}

/** One key: its state at a glance; open it for where to get it, its last test, and to change or remove it. */
export function KeyRow({ s, check, access, open, children }: { s: SecretStatus; check: AppSettings["checks"][string] | undefined; access: Access; open: boolean; children?: ReactNode }) {
  const state = keyState(s, check);
  const { optional, use, how } = helpParts(s.help);
  // What's wrong shows in the row itself, in place of what the key is for.
  const problem = state.tone !== "danger" ? null : s.unreadable ? "The master key changed. Save the key again." : check?.message;
  const stored = s.source === "saved" || s.unreadable;
  return (
    <details suppressHydrationWarning open={open} className="group/key">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-(--space-card) py-3.5 transition-colors hover:bg-white/[0.03] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-body font-medium text-ink">{s.label}</span>
          <span className={`block text-caption ${problem ? "text-danger" : "text-ink-muted"}`}>{problem ?? use}</span>
        </span>
        {optional && s.source === "missing" && !s.unreadable && <span className="text-caption text-ink-muted max-sm:hidden">Optional</span>}
        {s.source === "saved" && <code className="font-mono text-caption text-ink-muted max-sm:hidden">…{s.last4}</code>}
        {s.source === "environment" && <code className="font-mono text-caption text-ink-muted max-sm:hidden">.env</code>}
        <Badge tone={state.tone} dot>
          {state.label}
        </Badge>
        <Icon name="chevronRight" className="size-4 shrink-0 text-ink-muted transition-transform duration-(--dur-fast) group-open/key:rotate-90" />
      </summary>
      <div className="space-y-4 px-(--space-card) pt-1 pb-5 text-body">
        <p className="max-w-2xl text-ink-soft">{how}</p>
        {children}
        <dl className="grid gap-x-4 gap-y-1 text-caption sm:grid-cols-[6rem_1fr]">
          <dt className="text-ink-muted">Stored</dt>
          <dd className="text-ink-soft">
            {s.unreadable
              ? "Saved here, but can't be decrypted: the master key changed. Save the key again."
              : s.source === "saved"
                ? `Encrypted here, ends in ${s.last4}. Saved by ${s.updatedByEmail}${s.updatedAt ? ` on ${when(s.updatedAt)}` : ""}.`
                : s.source === "environment"
                  ? "In the server's .env file. A key saved here replaces it."
                  : "Not set"}
          </dd>
          <dt className="text-ink-muted">Last test</dt>
          <dd className="text-ink-soft">{check ? `${check.message} (${when(check.at)})` : "Not tested"}</dd>
          <dt className="text-ink-muted">Name in .env</dt>
          <dd>
            <code className="font-mono break-all text-ink-soft">{s.name}</code>
          </dd>
        </dl>
        {s.name === "CLAUDE_CODE_OAUTH_TOKEN" && (
          <Link href="/setup?step=claude" className="inline-block text-accent-strong hover:underline">
            Test Claude in the setup wizard
          </Link>
        )}
        {access.canEncrypt && access.recent && (
          <div className="flex flex-wrap items-center gap-2">
            <form action={saveKeyAction} className="flex min-w-0 flex-1 basis-72 items-center gap-2">
              <input type="hidden" name="name" value={s.name} />
              <Input
                name="value"
                type="password"
                required
                autoComplete="new-password"
                spellCheck={false}
                aria-label={`New value for ${s.label}`}
                placeholder={stored || s.source === "environment" ? "Paste a new key to replace it" : "Paste the key"}
                className="min-w-0 flex-1 font-mono"
              />
              <SubmitButton pendingText="Testing…">Test and save</SubmitButton>
            </form>
            {stored && (
              <form action={removeKeyAction}>
                <input type="hidden" name="name" value={s.name} />
                <IconButton type="submit" icon="trash" label={`Remove the ${s.label}`} variant="danger" tip="end" />
              </form>
            )}
          </div>
        )}
        {access.canEncrypt && !access.recent && (
          <div className="flex flex-wrap items-center gap-3 rounded-control border border-line bg-surface-1 p-3">
            <Icon name="lock" className="size-4 text-ink-muted" />
            <span className="min-w-0 flex-1 basis-48 text-caption text-ink-soft">Sign in again to change this key.</span>
            <SignInAgain tab={tabOfKey(s.name)} variant="outline" />
          </div>
        )}
      </div>
    </details>
  );
}

import { Card, EmptyState, Icon, IconButton, IconLink, Input, Notice, PageHeader, Panel, Section, StatusDot } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { encryptionConfigured, recentSecretEvents, secretStatus, type SecretStatus } from "@/lib/secrets";
import { recentSignIn } from "@/lib/session";
import { appSettings, type AppSettings } from "@/lib/setup";
import { removeKeyAction, saveKeyAction, sendKeysSignInLinkAction } from "./actions";
import { AlertsSetting } from "./alerts-setting";
import { ConnectorSetting } from "./connector-setting";
import { listConnectorKeys } from "@/lib/connector-keys";
import { env } from "@/lib/env";
import { appFor, listAccounts, redirectUri } from "@/lib/social/accounts";
import { ACCOUNT_PLATFORMS } from "@/lib/social/shared";
import { PostingAccounts } from "./posting-accounts";

function one(v: string | string[] | undefined) {
  return typeof v === "string" ? v : undefined;
}

function Status({ s }: { s: SecretStatus }) {
  if (s.unreadable) {
    return <span className="text-danger">Saved, but can&apos;t be decrypted. The master key changed; save the key again.</span>;
  }
  if (s.source === "saved") {
    return (
      <span className="text-success">
        Saved here · ends in <code className="font-mono text-ink">{s.last4}</code> · by {s.updatedByEmail} on {s.updatedAt?.toLocaleString()}
      </span>
    );
  }
  if (s.source === "environment") return <span className="text-ink-soft">Set in the server&apos;s .env file</span>;
  return <span className="text-warning">Not set</span>;
}

/** What's connected and what's off, with each connection's last test (from the setup wizard or saving here). */
function Checklist({ statuses, checks }: { statuses: SecretStatus[]; checks: AppSettings["checks"] }) {
  const claude = checks.CLAUDE;
  const rows = [
    {
      id: "CLAUDE",
      label: "Claude (assistant, Animation, Read image, Write text)",
      on: claude?.ok === true,
      note: claude ? claude.message : "Not checked yet",
      at: claude?.at,
    },
    ...statuses
      .filter((s) => s.name !== "CLAUDE_CODE_OAUTH_TOKEN")
      .map((s) => {
        const c = checks[s.name];
        const set = s.source !== "missing" && !s.unreadable;
        return {
          id: s.name,
          label: s.label,
          on: set && c?.ok !== false,
          note: !set ? (s.unreadable ? "Saved, but can't be decrypted" : "Not set") : (c?.message ?? (s.source === "environment" ? "Set in .env, not tested" : "Saved, not tested")),
          at: c?.at,
        };
      }),
  ];
  return (
    <Panel
      title="Setup checklist"
      actions={<IconLink href="/setup?step=claude" icon="settings" label="Run the setup wizard again" size="sm" tip="end" />}
      bodyClassName="pt-2"
    >
      <ul className="divide-y divide-line text-body">
        {rows.map((r) => (
          <li key={r.id} id={`check-${r.id}`} className="flex items-start justify-between gap-4 py-2.5">
            <span className={`flex items-center gap-2.5 ${r.on ? "text-ink" : "text-ink-muted"}`}>
              <StatusDot tone={r.on ? "success" : "neutral"} glow={r.on} className={r.on ? "" : "opacity-50"} />
              {r.label}
            </span>
            <span className="text-right text-caption text-ink-muted" title={r.at ? `Last test ${new Date(r.at).toLocaleString()}` : undefined}>
              {r.note}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default async function KeysPage({ searchParams }: PageProps<"/keys">) {
  const user = await requireUser();
  const sp = await searchParams;
  const { recent, minutesLeft } = await recentSignIn();
  const canEncrypt = encryptionConfigured();
  const [statuses, events, settings, connectorKeys] = await Promise.all([secretStatus(), recentSecretEvents(), appSettings(), listConnectorKeys(user)]);
  const [accounts, apps] = await Promise.all([
    listAccounts(user),
    Promise.all(ACCOUNT_PLATFORMS.map(async (platform) => ({ platform, ready: (await appFor(platform)) !== null, redirect: redirectUri(platform) }))),
  ]);
  const canEdit = recent && canEncrypt;

  const error = one(sp.error);
  const notice = one(sp.connected)
    ? `Connected ${one(sp.connected)}. Schedule posts from an episode's page.`
    : one(sp.saved)
    ? `Saved ${one(sp.saved)}. It's in use within about 15 seconds.`
    : one(sp.removed)
      ? `Removed ${one(sp.removed)}.`
      : one(sp.sent)
        ? `Sign-in link sent to ${user.email}. Open it to unlock key changes for 15 minutes.`
        : null;

  return (
    <div className="max-w-3xl">
      <PageHeader icon="keys"
        eyebrow="Manage"
        title="API keys"
        description={
          <>
            Keys are encrypted before they&apos;re stored and are never shown again after saving, only their last 4 characters. A key saved here replaces the
            same one in the server&apos;s .env file.
          </>
        }
      />

      <div className="space-y-(--space-section)">
        {(error || notice || !canEncrypt || (canEncrypt && !recent) || canEdit) && (
          <div className="space-y-3">
            {error && <Notice tone="danger">{error}</Notice>}
            {notice && (
              <div role="status">
                <Notice tone="success">{notice}</Notice>
              </div>
            )}
            {!canEncrypt && (
              <Notice tone="warning">
                Saving keys here is turned off: the server has no <code className="font-mono text-ink">KEYS_ENCRYPTION_KEY</code>. Add one to .env (
                <code className="font-mono text-ink">openssl rand -base64 32</code>) and restart. Until then, keys can only be set in .env.
              </Notice>
            )}
            {canEncrypt && !recent && (
              <Card surface="glass" className="flex flex-wrap items-center justify-between gap-3 p-4">
                <span className="flex items-center gap-2.5 text-body text-ink-soft">
                  <Icon name="keys" className="size-4 text-accent-strong" />
                  For security, changing keys needs a sign-in from the last 15 minutes.
                </span>
                <form action={sendKeysSignInLinkAction}>
                  <IconButton type="submit" icon="mail" label="Email me a sign-in link" variant="primary" tip="end" />
                </form>
              </Card>
            )}
            {canEdit && (
              <p className="flex items-center gap-2 text-caption text-ink-muted">
                <StatusDot tone="success" pulse />
                Changes unlocked for about <span className="font-mono tabular-nums text-ink-soft">{minutesLeft}</span> more minute{minutesLeft === 1 ? "" : "s"}.
              </p>
            )}
          </div>
        )}

        <Checklist statuses={statuses} checks={settings.checks} />

        <AlertsSetting />

        <ConnectorSetting url={`${env().APP_URL.replace(/\/$/, "")}/api/mcp`} keys={connectorKeys} canEdit={recent} />

        <PostingAccounts accounts={accounts} apps={apps} canEncrypt={canEncrypt} />

        <ul className="space-y-3">
          {statuses.map((s) => (
            <li key={s.name}>
              <Card className="space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-lead font-medium text-ink">
                    {s.label} <code className="ml-1 font-mono text-micro text-ink-faint">{s.name}</code>
                  </p>
                </div>
                <p className="text-caption text-ink-muted">{s.help}</p>
                <p className="text-body">
                  <Status s={s} />
                </p>
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <form action={saveKeyAction} className="flex min-w-72 flex-1 items-center gap-2">
                      <input type="hidden" name="name" value={s.name} />
                      <Input
                        name="value"
                        type="password"
                        required
                        autoComplete="new-password"
                        spellCheck={false}
                        aria-label={`New value for ${s.label}`}
                        placeholder={s.source === "missing" ? "Paste the key" : "Paste a new key to replace it"}
                        className="min-w-0 flex-1 font-mono"
                      />
                      <IconButton type="submit" icon="check" label="Save" variant="primary" />
                    </form>
                    {s.source === "saved" || s.unreadable ? (
                      <form action={removeKeyAction}>
                        <input type="hidden" name="name" value={s.name} />
                        <IconButton type="submit" icon="trash" label="Remove" variant="danger" tip="end" />
                      </form>
                    ) : null}
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>

        <Section title="Recent changes">
          {events.length === 0 && <EmptyState icon="clock" title="No changes yet." className="py-8" />}
          <ul className="space-y-1.5">
            {events.map((e, i) => (
              <li key={i} className="rounded-control border border-line bg-surface-2/60 px-3 py-2 text-body text-ink-soft">
                <span className="font-mono text-caption tabular-nums text-ink-muted">{e.at.toLocaleString()}</span> · {e.email}{" "}
                {e.action === "set" ? "saved" : "removed"} <code className="font-mono text-caption text-ink">{e.name}</code>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}

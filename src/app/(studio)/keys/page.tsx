import Link from "next/link";
import { Suspense } from "react";
import { buttonClass, Icon, Notice, PageHeader, Panel, StatusDot, Tabs } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listConnectorKeys } from "@/lib/connector-keys";
import { env } from "@/lib/env";
import { encryptionConfigured, recentSecretEvents, SECRET_DEFS, secretStatus, type SecretName, type SecretStatus } from "@/lib/secrets";
import { recentSignIn } from "@/lib/session";
import { appSettings, type AppSettings } from "@/lib/setup";
import { appFor, listAccounts, redirectUri } from "@/lib/social/accounts";
import { ACCOUNT_PLATFORMS } from "@/lib/social/shared";
import { AlertsSetting, SoundSetting } from "./alerts-setting";
import { ConnectorSetting } from "./connector-setting";
import { KeyRow, SignInAgain, type Access } from "./key-row";
import { PostingAccounts } from "./posting-accounts";
import { PostingLink } from "./posting-link";
import { checkOf, KEY_GROUPS, keyState, TABS, tabOf, tabOfKey, when, type SettingsTab } from "./settings";

// The page behind "Settings" in the menu. A tab per subject, like Analytics.

function one(v: string | string[] | undefined) {
  return typeof v === "string" ? v : undefined;
}

const labelOf = (name: string) => SECRET_DEFS[name as SecretName]?.label ?? name;

export default async function SettingsPage({ searchParams }: PageProps<"/keys">) {
  const user = await requireUser();
  const sp = await searchParams;
  const tab = tabOf(one(sp.tab));
  const { recent, minutesLeft } = await recentSignIn();
  const access: Access = { canEncrypt: encryptionConfigured(), recent };
  const [statuses, { checks }, accounts] = await Promise.all([secretStatus(), appSettings(), listAccounts(user)]);

  const error = one(sp.error);
  const connected = one(sp.connected);
  const saved = one(sp.saved);
  const removed = one(sp.removed);
  const notice = connected
    ? `Connected ${connected}. Schedule posts from an episode's page.`
    : saved
      ? `${labelOf(saved)} saved. It's in use within about 15 seconds.`
      : removed
        ? `${labelOf(removed)} removed.`
        : one(sp.sent)
          ? `Sign-in link sent to ${user.email}. Open it to unlock changes for 15 minutes.`
          : null;
  const openKey = one(sp.key);

  // A dot on the tabs where something stopped working.
  const attention = (t: SettingsTab) =>
    statuses.some((s) => tabOfKey(s.name) === t && keyState(s, checks[checkOf(s.name)]).tone === "danger") || (t === "accounts" && accounts.some((a) => a.needsReconnect));

  return (
    <div>
      <Suspense>
        <PostingLink />
      </Suspense>
      <PageHeader icon="settings" eyebrow="Manage" title="Settings" description="What Gen is connected to, and how it reaches you." actions={<></>} className="mb-5" />
      <Tabs
        label="Settings"
        className="mb-(--space-section) max-sm:[&>a]:gap-1.5 max-sm:[&>a]:px-2 max-sm:[&>a]:text-caption"
        value={tab}
        items={TABS.map((t) => ({
          value: t.value,
          href: `/keys?tab=${t.value}`,
          label: attention(t.value) ? (
            <>
              {t.label}
              <StatusDot tone="danger" />
              <span className="sr-only">(needs attention)</span>
            </>
          ) : (
            t.label
          ),
        }))}
      />

      {/* #posting is the whole tab, so the message a platform sends you back with is in view too. */}
      <div id={tab === "accounts" ? "posting" : undefined} className="max-w-4xl scroll-mt-20 space-y-4">
        {error && <Notice tone="danger">{error}</Notice>}
        {notice && (
          <div role="status">
            <Notice tone="success">{notice}</Notice>
          </div>
        )}
        {tab !== "general" && <Lock tab={tab} access={access} minutesLeft={minutesLeft} />}

        {tab === "keys" && <ApiKeys statuses={statuses} checks={checks} access={access} openKey={openKey} />}
        {tab === "accounts" && (
          <PostingAccounts
            accounts={accounts}
            apps={await Promise.all(ACCOUNT_PLATFORMS.map(async (platform) => ({ platform, ready: (await appFor(platform)) !== null, redirect: redirectUri(platform) })))}
            statuses={statuses}
            checks={checks}
            access={access}
            openKey={openKey}
          />
        )}
        {tab === "connector" && <ConnectorSetting url={`${env().APP_URL.replace(/\/$/, "")}/api/mcp`} keys={await listConnectorKeys(user)} canEdit={recent} />}
        {tab === "general" && <General />}
      </div>
    </div>
  );
}

/** Whether changes are unlocked: they need a sign-in from the last 15 minutes. */
function Lock({ tab, access, minutesLeft }: { tab: SettingsTab; access: Access; minutesLeft: number }) {
  if (!access.canEncrypt && tab !== "connector") {
    return (
      <Notice tone="warning">
        Saving keys here is turned off: the server has no <code className="font-mono text-ink">KEYS_ENCRYPTION_KEY</code>. Add one to .env (
        <code className="font-mono text-ink">openssl rand -base64 32</code>) and restart. Until then, keys can only be set in .env.
      </Notice>
    );
  }
  if (access.recent) {
    return (
      <p className="flex items-center gap-2 text-caption text-ink-muted">
        <StatusDot tone="success" />
        <span>
          Changes unlocked for about <span className="font-mono text-ink-soft tabular-nums">{minutesLeft}</span> more minute{minutesLeft === 1 ? "" : "s"}.
        </span>
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface-1 px-(--space-card) py-3">
      <span className="flex min-w-0 flex-1 basis-56 items-center gap-2.5 text-body text-ink-soft">
        <Icon name="lock" className="size-4 text-ink-muted" />
        Changing keys needs a sign-in from the last 15 minutes.
      </span>
      <SignInAgain tab={tab} />
    </div>
  );
}

async function ApiKeys({ statuses, checks, access, openKey }: { statuses: SecretStatus[]; checks: AppSettings["checks"]; access: Access; openKey?: string }) {
  const events = await recentSecretEvents();
  return (
    <>
      {KEY_GROUPS.map((g) => (
        <Panel key={g.title} title={g.title} className="overflow-hidden" bodyClassName="p-0 pt-2">
          <ul className="divide-y divide-line">
            {g.keys.map((name) => (
              <li key={name}>
                <KeyRow s={statuses.find((s) => s.name === name)!} check={checks[checkOf(name)]} access={access} open={openKey === name} />
              </li>
            ))}
          </ul>
        </Panel>
      ))}
      <p className="text-caption text-ink-muted">
        Keys are encrypted before they&apos;re stored and never shown again, only their last 4 characters. A key saved here replaces the same one in the server&apos;s .env file.
      </p>
      <Panel title="Recent changes" subtitle="Who saved or removed a key, posting apps included. Never the value." bodyClassName="text-body">
        {events.length ? (
          <ul className="max-h-64 space-y-2 overflow-y-auto">
            {events.map((e, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-x-4 text-ink-soft">
                <span>
                  {labelOf(e.name)}{" "}
                  <span className="text-ink-muted">
                    {e.action === "set" ? "saved" : "removed"} by {e.email}
                  </span>
                </span>
                <span className="font-mono text-caption text-ink-muted tabular-nums">{when(e.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted">No changes yet.</p>
        )}
      </Panel>
    </>
  );
}

function General() {
  return (
    <div className="divide-y divide-line rounded-card border border-line bg-surface-2 shadow-card">
      <AlertsSetting />
      <SoundSetting />
      <div className="flex items-center justify-between gap-4 p-(--space-card)">
        <div className="min-w-0">
          <h2 className="text-body font-medium text-ink">Setup wizard</h2>
          <p className="text-caption text-ink-muted">Go through the first setup again: Claude, the provider keys and email, one step at a time.</p>
        </div>
        <Link href="/setup?step=claude" className={buttonClass({ variant: "glass", size: "sm" })}>
          Open
        </Link>
      </div>
    </div>
  );
}

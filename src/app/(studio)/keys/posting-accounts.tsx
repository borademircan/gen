import { Badge, buttonClass, Section, StatusDot } from "@/components/ui";
import type { SecretStatus } from "@/lib/secrets";
import type { AppSettings } from "@/lib/setup";
import { SOCIAL, type AccountPlatform, type AccountView } from "@/lib/social/shared";
import { CopyField } from "./copy-field";
import { DisconnectAccount } from "./disconnect-account";
import { KeyRow, type Access } from "./key-row";
import { accountState, APP_KEYS } from "./settings";

export type PostingApp = { platform: AccountPlatform; ready: boolean; redirect: string };
const TEXT = { success: "text-ink-muted", warning: "text-warning", danger: "text-danger", neutral: "text-ink-muted" };

/** The Instagram accounts, Facebook Pages, LinkedIn profiles, YouTube channels and TikTok accounts episodes are posted to: a card per platform, with its app. */
export function PostingAccounts({
  accounts,
  apps,
  statuses,
  checks,
  access,
  openKey,
}: {
  accounts: AccountView[];
  apps: PostingApp[];
  statuses: SecretStatus[];
  checks: AppSettings["checks"];
  access: Access;
  openKey?: string;
}) {
  // Platforms whose sign-in ended come first.
  const broken = (p: AccountPlatform) => accounts.some((a) => a.platform === p && a.needsReconnect);
  const sorted = [...apps].sort((a, b) => Number(broken(b.platform)) - Number(broken(a.platform)));
  return (
    <Section title="Posting accounts">
      <p className="max-w-2xl text-body text-ink-muted">Where episodes can be posted from their Posts tab. Each platform needs your own app, made once: save its ID and secret, then connect.</p>
      <ul className="space-y-4">
        {sorted.map(({ platform, ready, redirect }) => {
          const own = accounts.filter((a) => a.platform === platform);
          const { label, account } = SOCIAL[platform];
          const app = statuses.find((s) => s.name === APP_KEYS[platform])!;
          return (
            <li key={platform} className="overflow-hidden rounded-card border border-line bg-surface-2 shadow-card">
              <div className="flex items-center justify-between gap-3 p-(--space-card)">
                <div className="min-w-0">
                  <h3 className="text-lead font-medium text-ink">{label}</h3>
                  {!own.length && <p className="text-caption text-ink-muted">{!access.canEncrypt ? "Needs KEYS_ENCRYPTION_KEY" : ready ? `No ${account} connected` : "Save the app below first"}</p>}
                </div>
                {ready && access.canEncrypt ? (
                  // A plain link: it leaves for the platform.
                  <a
                    href={`/api/social/${platform}/connect`}
                    aria-label={`${own.length ? "Connect again" : "Connect"}: ${label}`}
                    className={buttonClass({ variant: own.length && !broken(platform) ? "glass" : "primary", size: "sm" })}
                  >
                    {own.length ? "Connect again" : "Connect"}
                  </a>
                ) : (
                  <Badge>Not set up</Badge>
                )}
              </div>
              {own.length > 0 && (
                <ul className="space-y-3 px-(--space-card) pb-(--space-card)">
                  {own.map((a) => {
                    const state = accountState(a);
                    return (
                      <li key={a.id} className="flex items-center gap-3">
                        <StatusDot tone={state.tone} />
                        <span className="min-w-0 flex-1 text-body">
                          <span className="block truncate text-ink">{a.name}</span>
                          <span className={`block text-caption ${TEXT[state.tone]}`}>{state.label}</span>
                        </span>
                        <DisconnectAccount id={a.id} name={a.name} />
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="border-t border-line">
                <KeyRow s={app} check={checks[app.name]} access={access} open={openKey === app.name}>
                  <div className="space-y-1.5">
                    <p className="text-caption text-ink-muted">Redirect address, to add to your app</p>
                    <CopyField value={redirect} label={`Copy the ${label} redirect address`} />
                  </div>
                </KeyRow>
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

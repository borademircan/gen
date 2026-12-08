import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { encryptionConfigured, recentSecretEvents, secretStatus, type SecretStatus } from "@/lib/secrets";
import { recentSignIn } from "@/lib/session";
import { appSettings, type AppSettings } from "@/lib/setup";
import { removeKeyAction, saveKeyAction, sendKeysSignInLinkAction } from "./actions";

const field = "min-w-0 flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-1.5 text-sm outline-none focus:border-white/40";

function one(v: string | string[] | undefined) {
  return typeof v === "string" ? v : undefined;
}

function Status({ s }: { s: SecretStatus }) {
  if (s.unreadable) {
    return <span className="text-red-400">Saved, but can&apos;t be decrypted. The master key changed; save the key again.</span>;
  }
  if (s.source === "saved") {
    return (
      <span className="text-emerald-400">
        Saved here · ends in <code className="text-white/80">{s.last4}</code> · by {s.updatedByEmail} on {s.updatedAt?.toLocaleString()}
      </span>
    );
  }
  if (s.source === "environment") return <span className="text-white/60">Set in the server&apos;s .env file</span>;
  return <span className="text-amber-300">Not set</span>;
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
    <section className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">Setup checklist</h3>
        <Link href="/setup?step=claude" className="text-sm text-white/60 underline hover:text-white">
          Run the setup wizard again
        </Link>
      </div>
      <ul className="divide-y divide-white/10 text-sm">
        {rows.map((r) => (
          <li key={r.id} id={`check-${r.id}`} className="flex items-start justify-between gap-4 py-2">
            <span className={r.on ? "" : "text-white/60"}>
              <span aria-hidden className={r.on ? "text-emerald-400" : "text-white/30"}>
                {r.on ? "● " : "○ "}
              </span>
              {r.label}
            </span>
            <span className="text-right text-xs text-white/50" title={r.at ? `Last test ${new Date(r.at).toLocaleString()}` : undefined}>
              {r.note}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function KeysPage({ searchParams }: PageProps<"/keys">) {
  const user = await requireUser();
  const sp = await searchParams;
  const { recent, minutesLeft } = await recentSignIn();
  const canEncrypt = encryptionConfigured();
  const [statuses, events, settings] = await Promise.all([secretStatus(), recentSecretEvents(), appSettings()]);
  const canEdit = recent && canEncrypt;

  const error = one(sp.error);
  const notice = one(sp.saved)
    ? `Saved ${one(sp.saved)}. It's in use within about 15 seconds.`
    : one(sp.removed)
      ? `Removed ${one(sp.removed)}.`
      : one(sp.sent)
        ? `Sign-in link sent to ${user.email}. Open it to unlock key changes for 15 minutes.`
        : null;

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">API keys</h2>
        <p className="text-sm text-white/60">
          Keys are encrypted before they&apos;re stored and are never shown again after saving, only their last 4 characters.
          A key saved here replaces the same one in the server&apos;s .env file.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
          {notice}
        </p>
      )}
      {!canEncrypt && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          Saving keys here is turned off: the server has no <code>KEYS_ENCRYPTION_KEY</code>. Add one to .env (
          <code>openssl rand -base64 32</code>) and restart. Until then, keys can only be set in .env.
        </p>
      )}
      {canEncrypt && !recent && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-white/5 p-3 text-sm">
          <span className="text-white/70">For security, changing keys needs a sign-in from the last 15 minutes.</span>
          <form action={sendKeysSignInLinkAction}>
            <button className="rounded-md bg-white px-3 py-1.5 font-medium text-black">Email me a sign-in link</button>
          </form>
        </div>
      )}
      {canEdit && <p className="text-xs text-white/40">Changes unlocked for about {minutesLeft} more minute{minutesLeft === 1 ? "" : "s"}.</p>}

      <Checklist statuses={statuses} checks={settings.checks} />

      <ul className="space-y-4">
        {statuses.map((s) => (
          <li key={s.name} className="space-y-2 rounded-xl border border-white/10 bg-white/5 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">
                {s.label} <code className="text-xs text-white/40">{s.name}</code>
              </p>
            </div>
            <p className="text-xs text-white/50">{s.help}</p>
            <p className="text-sm">
              <Status s={s} />
            </p>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <form action={saveKeyAction} className="flex min-w-72 flex-1 gap-2">
                  <input type="hidden" name="name" value={s.name} />
                  <input
                    name="value"
                    type="password"
                    required
                    autoComplete="new-password"
                    spellCheck={false}
                    aria-label={`New value for ${s.label}`}
                    placeholder={s.source === "missing" ? "Paste the key" : "Paste a new key to replace it"}
                    className={field}
                  />
                  <button className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-black">Save</button>
                </form>
                {s.source === "saved" || s.unreadable ? (
                  <form action={removeKeyAction}>
                    <input type="hidden" name="name" value={s.name} />
                    <button className="rounded-md border border-red-400/40 px-3 py-1.5 text-sm text-red-300 hover:bg-red-400/10">Remove</button>
                  </form>
                ) : null}
              </div>
            )}
          </li>
        ))}
      </ul>

      <section className="space-y-2">
        <h3 className="text-sm font-medium text-white/70">Recent changes</h3>
        {events.length === 0 && <p className="text-sm text-white/40">No changes yet.</p>}
        <ul className="space-y-1 text-sm">
          {events.map((e, i) => (
            <li key={i} className="text-white/70">
              {e.at.toLocaleString()} · {e.email} {e.action === "set" ? "saved" : "removed"} <code className="text-white/50">{e.name}</code>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { encryptionConfigured, secretStatus, type SecretName, type SecretStatus } from "@/lib/secrets";
import {
  appSettings,
  canChangeSettings,
  ensureSetupCode,
  hasAccount,
  inDocker,
  isLocalInstall,
  mailFrom,
  setSetupStep,
  setupCodeProven,
  SETUP_STEPS,
  unlocks,
  type AppSettings,
  type SetupStep,
} from "@/lib/setup";
import {
  completeSetupAction,
  createOwnerAction,
  saveClaudeTokenAction,
  saveEmailAction,
  saveSetupKeyAction,
  sendSetupSignInLinkAction,
  testClaudeAction,
  verifyCodeAction,
} from "./actions";
import { SubmitButton } from "./submit-button";

// First-run setup wizard. Outside the studio layout, like /login. See src/lib/setup.ts.

const TITLES: Record<SetupStep, string> = {
  code: "Setup code",
  account: "Your account",
  claude: "Claude",
  images: "Images and video",
  voice: "Voice and music",
  extras: "Extras",
  email: "Email",
  done: "Done",
};

const KEY_STEPS: Partial<Record<SetupStep, { intro: string; keys: SecretName[] }>> = {
  images: {
    intro: "Image and video models run on these providers. fal covers the most; the others are optional.",
    keys: ["FAL_KEY", "BYTEPLUS_API_KEY", "REPLICATE_API_TOKEN"],
  },
  voice: { intro: "Speech and songs. Both optional.", keys: ["ELEVENLABS_API_KEY", "SUNO_API_KEY"] },
  extras: { intro: "Optional.", keys: ["PEXELS_API_KEY", "CIVITAI_API_TOKEN"] },
};

const field = "w-full min-w-0 rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm outline-none focus:border-white/40";
const card = "space-y-3 rounded-xl border border-white/10 bg-white/5 p-4";
const code = "rounded bg-black/40 px-1.5 py-0.5 text-[13px] text-white/80";

function one(v: string | string[] | undefined) {
  return typeof v === "string" ? v : undefined;
}

const isWizardStep = (s: string | null | undefined): s is SetupStep =>
  Boolean(s) && (SETUP_STEPS as readonly string[]).includes(s!) && s !== "code" && s !== "account";

function Check({ c }: { c?: AppSettings["checks"][string] }) {
  if (!c) return null;
  const tone = c.ok === true ? "text-emerald-400" : c.ok === false ? "text-red-400" : "text-amber-300";
  return (
    <p className={`text-xs ${tone}`}>
      Last test, {new Date(c.at).toLocaleString()}: {c.message}
    </p>
  );
}

function KeyState({ s }: { s?: SecretStatus }) {
  if (!s) return null;
  if (s.unreadable) return <span className="text-red-400">Saved, but can&apos;t be decrypted (the master key changed). Save it again.</span>;
  if (s.source === "saved") return <span className="text-emerald-400">Saved · ends in {s.last4}</span>;
  if (s.source === "environment") return <span className="text-white/60">Set in the server&apos;s .env file</span>;
  return <span className="text-amber-300">Not set</span>;
}

export default async function SetupPage({ searchParams }: PageProps<"/setup">) {
  const sp = await searchParams;
  const account = await hasAccount();
  const user = await getCurrentUser();
  const settings = await appSettings();

  let step: SetupStep;
  if (!account) {
    if (await setupCodeProven()) step = "account";
    else {
      await ensureSetupCode();
      step = "code";
    }
  } else {
    // After the account exists, the wizard is the owner's: same sign-in as everywhere else.
    const asked = one(sp.step);
    if (!user) redirect(`/login?${new URLSearchParams({ next: isWizardStep(asked) ? `/setup?step=${asked}` : "/setup" })}`);
    step = isWizardStep(asked) ? asked : isWizardStep(settings.setupStep) ? settings.setupStep : "claude";
    if (step !== settings.setupStep) await setSetupStep(step);
  }

  const shown = SETUP_STEPS.filter((s) => s !== "code" || !isLocalInstall());
  const at = shown.indexOf(step);
  const prev = at > 0 && isWizardStep(shown[at - 1]) ? shown[at - 1] : null;
  const next = shown[at + 1] ?? null;
  const editable = account && (await canChangeSettings()) && encryptionConfigured();
  const statuses = account ? await secretStatus() : [];
  const statusOf = (n: SecretName) => statuses.find((s) => s.name === n);

  const error = one(sp.error);
  const saved = one(sp.saved);
  const sent = one(sp.sent);

  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 p-6">
      <header className="space-y-3">
        <h1 className="text-xl font-semibold">Set up Gen</h1>
        <ol className="flex flex-wrap gap-1.5 text-xs">
          {shown.map((s, i) => (
            <li
              key={s}
              aria-current={s === step ? "step" : undefined}
              className={`rounded-full px-2.5 py-1 ${s === step ? "bg-white text-black" : i < at ? "bg-white/15 text-white/80" : "bg-white/5 text-white/40"}`}
            >
              {i + 1}. {TITLES[s]}
            </li>
          ))}
        </ol>
      </header>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
          Saved. It&apos;s in use within about 15 seconds.
        </p>
      )}
      {account && !encryptionConfigured() && step !== "done" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          Keys can&apos;t be saved yet: the server has no <code>KEYS_ENCRYPTION_KEY</code>. Run <code className={code}>pnpm setup:env</code> (or add one to .env with{" "}
          <code className={code}>openssl rand -base64 32</code>) and restart.
        </p>
      )}
      {sent && (
        <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
          Sign-in link sent to {user?.email}. Open it to unlock changes here for 15 minutes. Without email set up, it&apos;s in the server log.
        </p>
      )}
      {account && encryptionConfigured() && !editable && step !== "done" && (
        <form action={sendSetupSignInLinkAction} className="flex flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-white/5 p-3 text-sm">
          <input type="hidden" name="step" value={step} />
          <span className="text-white/70">For security, changing keys needs a sign-in from the last 15 minutes.</span>
          <SubmitButton pendingText="Sending…">Email me a sign-in link</SubmitButton>
        </form>
      )}

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">{TITLES[step]}</h2>

        {step === "code" && (
          <form action={verifyCodeAction} className={card}>
            <p className="text-sm text-white/70">
              This server is new. To show it&apos;s yours, enter the setup code it printed to its log. On Docker:
            </p>
            <pre className="overflow-x-auto rounded-lg bg-black/40 p-3 text-[13px]">docker compose logs app | grep &quot;Setup code&quot;</pre>
            <p className="text-xs text-white/50">
              Otherwise it&apos;s in the output of the terminal running Gen. A code works for an hour; after that, reload this page and a new one is printed.
            </p>
            <div className="flex gap-2">
              <input name="code" required autoComplete="one-time-code" spellCheck={false} placeholder="ABCD-EFGH" aria-label="Setup code" className={field} />
              <SubmitButton pendingText="Checking…">Continue</SubmitButton>
            </div>
          </form>
        )}

        {step === "account" && (
          <form action={createOwnerAction} className={card}>
            <p className="text-sm text-white/70">
              The one account that signs in to Gen. You&apos;re signed in as soon as it&apos;s made; later, sign-in links go to this address.
            </p>
            <input name="email" type="email" required autoComplete="email" placeholder="Email" aria-label="Email" className={field} />
            <input name="name" autoComplete="name" placeholder="Name (optional)" aria-label="Name" className={field} />
            <SubmitButton pendingText="Creating…">Create the account</SubmitButton>
          </form>
        )}

        {step === "claude" && (
          <ClaudeStep settings={settings} token={statusOf("CLAUDE_CODE_OAUTH_TOKEN")} editable={editable} docker={inDocker()} />
        )}

        {KEY_STEPS[step] && <KeyStep step={step} statuses={statuses} settings={settings} editable={editable} />}

        {step === "email" && <EmailStep settings={settings} smtp={statusOf("SMTP_URL")} editable={editable} from={await mailFrom()} />}

        {step === "done" && <DoneStep settings={settings} statuses={statuses} />}
      </section>

      {account && step !== "done" && (
        <nav className="flex items-center justify-between border-t border-white/10 pt-4 text-sm">
          {prev ? (
            <Link href={`/setup?step=${prev}`} className="text-white/60 hover:text-white">
              ← Back
            </Link>
          ) : (
            <span />
          )}
          {next && (
            <Link href={`/setup?step=${next}`} className="rounded-md border border-white/15 px-3 py-1.5 hover:bg-white/10">
              {next === "done" ? "Finish" : "Next"} →
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}

function ClaudeStep({ settings, token, editable, docker }: { settings: AppSettings; token?: SecretStatus; editable: boolean; docker: boolean }) {
  const local = (
    <div key="local" className={card}>
      <h3 className="font-medium">On this computer</h3>
      <p className="text-sm text-white/70">
        If Claude Code is installed here and signed in, there&apos;s nothing to paste. Press Check. If it isn&apos;t signed in, open a terminal, run{" "}
        <code className={code}>claude</code>, then <code className={code}>/login</code>, then come back and check again.
      </p>
    </div>
  );
  const server = (
    <div key="server" className={card}>
      <h3 className="font-medium">On a server or in Docker</h3>
      <p className="text-sm text-white/70">
        On your own computer, run <code className={code}>claude setup-token</code>, sign in, and paste what it prints. It&apos;s tested with Claude before it&apos;s saved
        (encrypted, like the other keys).
      </p>
      <p className="text-sm">
        <KeyState s={token} />
      </p>
      {editable && (
        <form action={saveClaudeTokenAction} className="flex gap-2">
          <input name="value" type="password" required autoComplete="off" spellCheck={false} placeholder="Paste the token" aria-label="Claude sign-in token" className={field} />
          <SubmitButton pendingText="Testing…">Test and save</SubmitButton>
        </form>
      )}
    </div>
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-white/70">
        The assistant, Animation, Read image and Write text use Claude through Claude Code, on your own Claude plan. Gen never sees your Claude password.
      </p>
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">Is Claude working on this server?</p>
          <form action={testClaudeAction}>
            <SubmitButton pendingText="Asking Claude…">Check</SubmitButton>
          </form>
        </div>
        <Check c={settings.checks.CLAUDE} />
      </div>
      {docker ? [server, local] : [local, server]}
      <p className="text-xs text-white/50">
        Using your Claude plan here is fine only because Gen is a single-person app used by the plan&apos;s owner. Don&apos;t give other people accounts. Skipping this step
        leaves the assistant, Animation, Read image and Write text off until Claude works.
      </p>
    </div>
  );
}

async function KeyStep({ step, statuses, settings, editable }: { step: SetupStep; statuses: SecretStatus[]; settings: AppSettings; editable: boolean }) {
  const def = KEY_STEPS[step]!;
  const what = await unlocks();
  return (
    <div className="space-y-4">
      <p className="text-sm text-white/70">{def.intro} Each key is tested before it&apos;s saved, with a free call that makes nothing.</p>
      {def.keys.map((name) => {
        const s = statuses.find((x) => x.name === name)!;
        return (
          <div key={name} className={card}>
            <p className="font-medium">
              {s.label}
              {name === "FAL_KEY" && <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-white/70">Recommended</span>}
            </p>
            <p className="text-xs text-white/50">{s.help}</p>
            {what[name] && <p className="text-xs text-white/70">Turns on {what[name]}</p>}
            <p className="text-sm">
              <KeyState s={s} />
            </p>
            <Check c={settings.checks[name]} />
            {editable && (
              <form action={saveSetupKeyAction} className="flex gap-2">
                <input type="hidden" name="step" value={step} />
                <input type="hidden" name="name" value={name} />
                <input
                  name="value"
                  type="password"
                  required
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={s.source === "missing" ? "Paste the key" : "Paste a new key to replace it"}
                  aria-label={`Value for ${s.label}`}
                  className={field}
                />
                <SubmitButton pendingText="Testing…">Test and save</SubmitButton>
              </form>
            )}
          </div>
        );
      })}
    </div>
  );
}

function EmailStep({ settings, smtp, editable, from }: { settings: AppSettings; smtp?: SecretStatus; editable: boolean; from: string }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-white/70">
        Sign-in links are sent by email. Optional: without it, each link is written to the server log instead. On Docker:{" "}
        <code className={code}>docker compose logs app | grep &quot;Sign-in link&quot;</code>
      </p>
      <div className={card}>
        <p className="text-sm">
          Mail server: <KeyState s={smtp} />
        </p>
        <Check c={settings.checks.SMTP_URL} />
        {editable && (
          <form action={saveEmailAction} className="space-y-2">
            <input
              name="smtp"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={smtp?.source === "missing" ? "smtps://<user>:<password>@<smtp host>:465" : "Leave empty to keep the current mail server"}
              aria-label="SMTP URL"
              className={field}
            />
            <input name="from" defaultValue={from} placeholder="Gen <gen@your-domain.com>" aria-label="From address" className={field} />
            <p className="text-xs text-white/50">A test email goes to your account address before anything is saved.</p>
            <SubmitButton pendingText="Sending a test…">Send a test and save</SubmitButton>
          </form>
        )}
      </div>
    </div>
  );
}

function DoneStep({ settings, statuses }: { settings: AppSettings; statuses: SecretStatus[] }) {
  const rows = [
    { label: "Claude", on: settings.checks.CLAUDE?.ok === true, note: settings.checks.CLAUDE?.message ?? "Not checked" },
    ...statuses
      .filter((s) => s.name !== "CLAUDE_CODE_OAUTH_TOKEN")
      .map((s) => ({
        label: s.label,
        on: s.source !== "missing" && !s.unreadable && settings.checks[s.name]?.ok !== false,
        note: settings.checks[s.name]?.message ?? (s.source === "missing" ? "Not set" : s.source === "environment" ? "Set in .env, not tested" : "Saved, not tested"),
      })),
  ];
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/5 text-sm">
        {rows.map((r) => (
          <li key={r.label} className="flex items-start justify-between gap-4 p-3">
            <span>{r.label}</span>
            <span className={`text-right text-xs ${r.on ? "text-emerald-400" : "text-white/50"}`}>
              {r.on ? "On" : "Off"} · {r.note}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-white/60">
        Anything that&apos;s off can be added later on the Keys page, which keeps this list, or by running the setup again from there.
      </p>
      <form action={completeSetupAction}>
        <SubmitButton pendingText="Opening…" className="rounded-lg bg-white px-4 py-2 font-medium text-black disabled:opacity-50">
          Open Gen
        </SubmitButton>
      </form>
    </div>
  );
}

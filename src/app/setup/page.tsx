import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Badge, Field, Icon, Input, Notice, StatusDot, buttonClass, cn, fieldClass, AppIcon } from "@/components/ui";
import { getCurrentUser } from "@/lib/auth";
import { encryptionConfigured, secret, secretStatus, type SecretName, type SecretStatus } from "@/lib/secrets";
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
import { parseSmtpUrl, splitFrom, type SmtpFields } from "@/lib/smtp-fields";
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

// 24×24 stroke icons, drawn like the studio nav's.
const STEP_ICONS: Record<SetupStep, string> = {
  code: "M4 11h16v9H4z M8 11V8a4 4 0 0 1 8 0v3",
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6",
  claude: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M18 16l.8 2.2L21 19l-2.2.8L18 22l-.8-2.2L15 19l2.2-.8z",
  images: "M4 5h16v14H4z M4 15l4-4 4 4 3-3 5 5 M15.5 9.5a1 1 0 1 0 0-.01",
  voice: "M9 18V5l12-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  extras: "M12 5v14 M5 12h14",
  email: "M3 6h18v12H3z M3 7l9 6 9-6",
  done: "M5 12.5l4.5 4.5L19 7",
};

function StepIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

const KEY_STEPS: Partial<Record<SetupStep, { intro: string; keys: SecretName[] }>> = {
  images: {
    intro: "Image and video models run on these providers. fal covers the most; the others are optional.",
    keys: ["FAL_KEY", "BYTEPLUS_API_KEY", "REPLICATE_API_TOKEN"],
  },
  voice: { intro: "Speech and songs. Both optional.", keys: ["ELEVENLABS_API_KEY", "SUNO_API_KEY"] },
  extras: { intro: "Optional.", keys: ["PEXELS_API_KEY", "OPENVERSE_KEY", "CIVITAI_API_TOKEN"] },
};

const field = cn(fieldClass, "h-10 min-w-0");
// A step's card. A class (not the Card component) because most cards here are <form>s.
const card = "glass-2 space-y-4 rounded-card p-(--space-card)";
const code = "rounded-chip bg-surface-3 px-1.5 py-0.5 font-mono text-[12.5px] text-ink";
const lead = "text-body text-ink-soft";
const hint = "text-caption text-ink-faint";

function one(v: string | string[] | undefined) {
  return typeof v === "string" ? v : undefined;
}

const isWizardStep = (s: string | null | undefined): s is SetupStep =>
  Boolean(s) && (SETUP_STEPS as readonly string[]).includes(s!) && s !== "code" && s !== "account";

function Check({ c }: { c?: AppSettings["checks"][string] }) {
  if (!c) return null;
  const tone = c.ok === true ? "text-success" : c.ok === false ? "text-danger" : "text-warning";
  return (
    <p className={`flex items-start gap-1.5 text-caption ${tone}`}>
      <Icon name={c.ok === true ? "check" : c.ok === false ? "warning" : "clock"} className="mt-0.5 size-3.5" />
      <span className="min-w-0">
        Last test, {new Date(c.at).toLocaleString()}: {c.message}
      </span>
    </p>
  );
}

function Status({ tone, children }: { tone: "success" | "danger" | "warning" | "neutral"; children: ReactNode }) {
  const text = { success: "text-success", danger: "text-danger", warning: "text-warning", neutral: "text-ink-muted" }[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 ${text}`}>
      <StatusDot tone={tone} />
      {children}
    </span>
  );
}

function KeyState({ s }: { s?: SecretStatus }) {
  if (!s) return null;
  if (s.unreadable) return <Status tone="danger">Saved, but can&apos;t be decrypted (the master key changed). Save it again.</Status>;
  if (s.source === "saved") return <Status tone="success">Saved · ends in {s.last4}</Status>;
  if (s.source === "environment") return <Status tone="neutral">Set in the server&apos;s .env file</Status>;
  return <Status tone="warning">Not set</Status>;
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
    const canOpen = (s: string | undefined): s is SetupStep => s === "account" || isWizardStep(s);
    if (!user) redirect(`/login?${new URLSearchParams({ next: canOpen(asked) ? `/setup?step=${asked}` : "/setup" })}`);
    step = canOpen(asked) ? asked : isWizardStep(settings.setupStep) ? settings.setupStep : "claude";
    if (step !== settings.setupStep) await setSetupStep(step);
  }

  const shown = SETUP_STEPS.filter((s) => s !== "code" || !isLocalInstall());
  const at = shown.indexOf(step);
  // After the account exists, its step opens as a read-only summary; the setup code never reopens.
  const openable = (s: SetupStep) => account && (s === "account" || isWizardStep(s));
  const prev = at > 0 && openable(shown[at - 1]) ? shown[at - 1] : null;
  const next = shown[at + 1] ?? null;
  const editable = account && (await canChangeSettings()) && encryptionConfigured();
  const statuses = account ? await secretStatus() : [];
  const statusOf = (n: SecretName) => statuses.find((s) => s.name === n);

  const error = one(sp.error);
  const saved = one(sp.saved);
  const sent = one(sp.sent);

  return (
    <main className="bg-aurora flex-1">
      <div className="mx-auto w-full max-w-2xl space-y-6 px-6 py-10">
        <header className="space-y-5">
          <div className="flex items-center gap-3">
            <AppIcon className="size-11" />
            <h1 className="text-headline font-semibold text-ink">Set up Gen</h1>
          </div>
          {/* One line: the current step shows its name, the others are icons with their name as a tooltip. */}
          <ol className="glass-1 flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-full p-1 text-caption">
            {shown.map((s, i) => {
              const current = s === step;
              const label = `${i + 1}. ${TITLES[s]}`;
              const tone = current ? "bg-ink font-medium text-canvas shadow-card" : i < at ? "bg-accent-soft text-accent-strong" : "text-ink-faint";
              const body = (
                <>
                  <StepIcon d={STEP_ICONS[s]} />
                  {current && <span className="whitespace-nowrap">{label}</span>}
                </>
              );
              const shape = `flex h-8 shrink-0 items-center gap-1.5 rounded-full ${current ? "px-3" : "w-8 justify-center"} ${tone}`;
              // Once the account exists, every wizard step can be opened from here.
              const linkable = !current && openable(s);
              return (
                <li key={s} aria-current={current ? "step" : undefined}>
                  {linkable ? (
                    <Link href={`/setup?step=${s}`} title={label} aria-label={label} className={`${shape} transition-colors hover:bg-white/10 hover:text-ink`}>
                      {body}
                    </Link>
                  ) : (
                    <span title={current ? undefined : label} aria-label={current ? undefined : label} className={shape}>
                      {body}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </header>

        {error && <Notice tone="danger">{error}</Notice>}
        {saved && (
          <div role="status">
            <Notice tone="success">Saved. It&apos;s in use within about 15 seconds.</Notice>
          </div>
        )}
        {account && !encryptionConfigured() && step !== "done" && (
          <Notice tone="warning">
            Keys can&apos;t be saved yet: the server has no <code className={code}>KEYS_ENCRYPTION_KEY</code>. Run <code className={code}>pnpm setup:env</code> (or add one to .env
            with <code className={code}>openssl rand -base64 32</code>) and restart.
          </Notice>
        )}
        {sent && (
          <div role="status">
            <Notice tone="success">
              Sign-in link sent to {user?.email}. Open it to unlock changes here for 15 minutes. Without email set up, it&apos;s in the server log.
            </Notice>
          </div>
        )}
        {account && encryptionConfigured() && !editable && step !== "done" && (
          <form action={sendSetupSignInLinkAction} className="glass-1 flex flex-wrap items-center gap-3 rounded-card p-4 text-body">
            <input type="hidden" name="step" value={step} />
            <Icon name="keys" className="size-4 text-ink-muted" />
            <span className="min-w-0 flex-1 text-ink-soft">For security, changing keys needs a sign-in from the last 15 minutes.</span>
            <SubmitButton pendingText="Sending…" className={buttonClass({ variant: "outline", size: "sm" })}>
              Email me a sign-in link
            </SubmitButton>
          </form>
        )}

        <section className="space-y-4">
          <h2 className="text-title font-semibold text-ink">{TITLES[step]}</h2>

          {step === "code" && (
            <form action={verifyCodeAction} className={card}>
              <p className={lead}>This server is new. To show it&apos;s yours, enter the setup code it printed to its log. On Docker:</p>
              <pre className="overflow-x-auto rounded-control border border-line bg-surface-1 p-3 font-mono text-[12.5px] text-ink-soft">
                docker compose logs app | grep &quot;Setup code&quot;
              </pre>
              <p className={hint}>
                Otherwise it&apos;s in the output of the terminal running Gen. A code works for an hour; after that, reload this page and a new one is printed.
              </p>
              <div className="flex gap-2">
                <input
                  name="code"
                  required
                  autoComplete="one-time-code"
                  spellCheck={false}
                  placeholder="ABCD-EFGH"
                  aria-label="Setup code"
                  className={cn(field, "font-mono tracking-wider")}
                />
                <SubmitButton pendingText="Checking…">Continue</SubmitButton>
              </div>
            </form>
          )}

          {step === "account" && account && (
            <div className="glass-2 flex items-center gap-4 rounded-card p-(--space-card)">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-strong">
                <Icon name="character" className="size-5" />
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className="text-body text-ink-soft">
                  Signed in as <span className="font-medium text-ink">{user?.email}</span>
                </p>
                <p className={hint}>This is the one account that signs in to Gen; sign-in links go to this address.</p>
              </div>
            </div>
          )}

          {step === "account" && !account && (
            <form action={createOwnerAction} className={card}>
              <p className={lead}>The one account that signs in to Gen. You&apos;re signed in as soon as it&apos;s made; later, sign-in links go to this address.</p>
              <input name="email" type="email" required autoComplete="email" placeholder="Email" aria-label="Email" className={field} />
              <input name="name" autoComplete="name" placeholder="Name (optional)" aria-label="Name" className={field} />
              <SubmitButton pendingText="Creating…">Create the account</SubmitButton>
            </form>
          )}

          {step === "claude" && (
            <ClaudeStep settings={settings} token={statusOf("CLAUDE_CODE_OAUTH_TOKEN")} editable={editable} docker={inDocker()} on={one(sp.on)} />
          )}

          {KEY_STEPS[step] && <KeyStep step={step} statuses={statuses} settings={settings} editable={editable} />}

          {step === "email" && <EmailStep settings={settings} smtp={statusOf("SMTP_URL")} current={parseSmtpUrl(secret("SMTP_URL"))} editable={editable} from={splitFrom(await mailFrom())} />}

          {step === "done" && <DoneStep settings={settings} statuses={statuses} />}
        </section>

        {account && step !== "done" && (
          <nav className="flex items-center justify-between border-t border-line pt-5">
            {prev ? (
              <Link href={`/setup?step=${prev}`} className={buttonClass({ variant: "ghost" })}>
                <Icon name="left" className="size-[18px]" />
                Back
              </Link>
            ) : (
              <span />
            )}
            {next && (
              <Link href={`/setup?step=${next}`} className={buttonClass({ variant: next === "done" ? "flare" : "primary" })}>
                {next === "done" ? "Finish" : "Next"}
                <Icon name="right" className="size-[18px]" />
              </Link>
            )}
          </nav>
        )}
      </div>
    </main>
  );
}

function ClaudeStep({ settings, token, editable, docker, on }: { settings: AppSettings; token?: SecretStatus; editable: boolean; docker: boolean; on?: string }) {
  // Sub-tabs for where Gen runs; the default follows whether this server is in Docker.
  const mode = on === "local" || on === "server" ? on : docker ? "server" : "local";
  const tabs = [
    { id: "local", label: "This computer" },
    { id: "server", label: "Server or Docker" },
  ] as const;
  return (
    <div className="space-y-4">
      <p className={lead}>
        The assistant, Animation, Read image and Write text use Claude through Claude Code, on your own Claude plan. Gen never sees your Claude password.
      </p>
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-body font-medium text-ink">Is Claude working on this server?</p>
          <form action={testClaudeAction}>
            <SubmitButton pendingText="Asking Claude…" className={buttonClass({ variant: "outline", size: "sm" })}>
              Check
            </SubmitButton>
          </form>
        </div>
        <Check c={settings.checks.CLAUDE} />
      </div>
      <div className={card}>
        {/* Looks like the kit's SubTabs; links (not buttons) so the page stays a server component. */}
        <div role="tablist" aria-label="Where Gen runs" className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-control border border-line bg-surface-1 p-0.5">
          {tabs.map((t) => (
            <Link
              key={t.id}
              role="tab"
              aria-selected={mode === t.id}
              href={`/setup?step=claude&on=${t.id}`}
              replace
              scroll={false}
              className={`inline-flex h-7 shrink-0 items-center rounded-[10px] px-3 text-caption font-medium whitespace-nowrap transition-colors ${
                mode === t.id ? "bg-surface-4 text-ink shadow-card" : "text-ink-muted hover:text-ink"
              }`}
            >
              {t.label}
            </Link>
          ))}
        </div>
        {mode === "local" ? (
          <p role="tabpanel" className={lead}>
            If Claude Code is installed here and signed in, there&apos;s nothing to paste. Press Check. If it isn&apos;t signed in, open a terminal, run{" "}
            <code className={code}>claude</code>, then <code className={code}>/login</code>, then come back and check again.
          </p>
        ) : (
          <div role="tabpanel" className="space-y-3">
            <p className={lead}>
              On your own computer, run <code className={code}>claude setup-token</code>, sign in, and paste what it prints. It&apos;s tested with Claude before it&apos;s saved
              (encrypted, like the other keys).
            </p>
            <p className="text-body">
              <KeyState s={token} />
            </p>
            {editable && (
              <form action={saveClaudeTokenAction} className="flex gap-2">
                <input name="value" type="password" required autoComplete="off" spellCheck={false} placeholder="Paste what it prints" aria-label="Claude sign-in code" className={field} />
                <SubmitButton pendingText="Testing…">Test and save</SubmitButton>
              </form>
            )}
          </div>
        )}
      </div>
      <p className={hint}>
        Using your Claude plan here is fine only because Gen is a single-person app used by the plan&apos;s owner. Don&apos;t give other people accounts. Skipping this step leaves
        the assistant, Animation, Read image and Write text off until Claude works.
      </p>
    </div>
  );
}

async function KeyStep({ step, statuses, settings, editable }: { step: SetupStep; statuses: SecretStatus[]; settings: AppSettings; editable: boolean }) {
  const def = KEY_STEPS[step]!;
  const what = await unlocks();
  return (
    <div className="space-y-4">
      <p className={lead}>{def.intro} Each key is tested before it&apos;s saved, with a free call that makes nothing.</p>
      {def.keys.map((name) => {
        const s = statuses.find((x) => x.name === name)!;
        return (
          <div key={name} className={card}>
            <div className="space-y-1">
              <p className="flex flex-wrap items-center gap-2 text-lead font-medium text-ink">
                {s.label}
                {name === "FAL_KEY" && <Badge tone="accent">Recommended</Badge>}
              </p>
              <p className={hint}>{s.help}</p>
            </div>
            {what[name] && (
              <p className="flex items-center gap-1.5 text-caption text-ink-soft">
                <Icon name="sparkles" className="size-3.5 text-accent-strong" />
                Turns on {what[name]}
              </p>
            )}
            <p className="text-body">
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

function EmailStep({
  settings,
  smtp,
  current,
  editable,
  from,
}: {
  settings: AppSettings;
  smtp?: SecretStatus;
  current: SmtpFields | null;
  editable: boolean;
  from: { name: string; email: string };
}) {
  return (
    <div className="space-y-4">
      <p className={lead}>
        Sign-in links are sent by email. Optional: without it, each link is written to the server log instead. On Docker:{" "}
        <code className={code}>docker compose logs app | grep &quot;Sign-in link&quot;</code>
      </p>
      <div className={card}>
        <p className="flex flex-wrap items-center gap-2 text-body text-ink">
          Mail server: <KeyState s={smtp} />
        </p>
        <Check c={settings.checks.SMTP_URL} />
        {editable && (
          <form action={saveEmailAction} className="space-y-4 border-t border-line pt-4">
            <div className="grid grid-cols-[1fr_6rem] gap-3">
              <Field label="Host">
                <Input name="host" required defaultValue={current?.host} placeholder="smtp.resend.com" spellCheck={false} />
              </Field>
              <Field label="Port">
                <Input name="port" required defaultValue={current?.port ?? "465"} inputMode="numeric" />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="User name">
                <Input name="user" required defaultValue={current?.user} placeholder="resend" autoComplete="off" spellCheck={false} />
              </Field>
              <Field label="Password or API key">
                <Input name="pass" type="password" required={!current} placeholder={current ? "Leave empty to keep it" : ""} autoComplete="new-password" />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="From name">
                <Input name="fromName" defaultValue={from.name} placeholder="Gen" />
              </Field>
              <Field label="From address">
                <Input name="fromEmail" type="email" required defaultValue={from.email} />
              </Field>
            </div>
            <p className={hint}>
              Resend: host smtp.resend.com, user name resend, your API key as the password. Port 465 suits most providers; use 587 if yours says so. A test email goes to your
              account address before anything is saved.
            </p>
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
    <div className="space-y-5">
      <ul className="glass-2 divide-y divide-line overflow-hidden rounded-card text-body">
        {rows.map((r) => (
          <li key={r.label} className="flex items-start justify-between gap-4 px-4 py-3">
            <span className="flex items-center gap-2.5 text-ink">
              <StatusDot tone={r.on ? "success" : "neutral"} glow={r.on} />
              {r.label}
            </span>
            <span className={`text-right text-caption ${r.on ? "text-success" : "text-ink-faint"}`}>
              {r.on ? "On" : "Off"} · {r.note}
            </span>
          </li>
        ))}
      </ul>
      <p className={lead}>Anything that&apos;s off can be added later on the Keys page, which keeps this list, or by running the setup again from there.</p>
      <form action={completeSetupAction}>
        <SubmitButton pendingText="Opening…" className={buttonClass({ variant: "flare", size: "lg" })}>
          Open Gen
        </SubmitButton>
      </form>
    </div>
  );
}

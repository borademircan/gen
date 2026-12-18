"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Field, IconButton, Input, Select, Textarea, cn } from "@/components/ui";
import { COMMAND, MAX_SKILL_STEPS, SKILL_CHECKS, commandFrom, type SkillCheck, type SkillStep, type SkillView } from "@/lib/skills-shared";

type Fields = Pick<SkillView, "name" | "command" | "description" | "steps">;
const pick = (s: SkillView): Fields => ({ name: s.name, command: s.command, description: s.description, steps: s.steps });

const CHECK_STYLE: Record<SkillCheck, string> = {
  none: "border-line",
  ask: "border-accent/40 bg-accent-soft/40",
  review: "border-warning/40 bg-warning-soft/40",
};

/** A skill's name, command, description and steps; Save sends it all. Leaving with unsaved changes asks first. */
export function SkillForm({ skill }: { skill: SkillView }) {
  const router = useRouter();
  const [saved, setSaved] = useState<Fields>(() => pick(skill));
  const [f, setF] = useState<Fields>(() => pick(skill));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(saved);

  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => {
    setF((x) => ({ ...x, [k]: v }));
    setNote(null);
  };
  const setStep = (i: number, s: Partial<SkillStep>) => set("steps", f.steps.map((x, j) => (j === i ? { ...x, ...s } : x)));
  const move = (i: number, by: number) => {
    const next = [...f.steps];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    set("steps", next);
  };

  const problems = [
    !f.name.trim() && "Give the skill a name",
    !COMMAND.test(f.command) && "The command is lower-case letters, digits and dashes, starting with a letter",
    f.steps.some((s) => !s.text.trim()) && "A step is empty: write what to do, or remove it",
  ].filter(Boolean) as string[];

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/skills/${skill.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(f) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { skill?: SkillView; error?: string } | undefined;
    setBusy(false);
    if (!res?.ok || !data?.skill) return setError(data?.error ?? "Couldn't save. Try again.");
    setSaved(pick(data.skill));
    setF(pick(data.skill));
    setNote("Saved");
    router.refresh();
  }

  async function remove() {
    if (!confirm(`Delete the skill /${saved.command}?`)) return;
    setBusy(true);
    const res = await fetch(`/api/skills/${skill.id}`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError("Couldn't delete. Try again.");
    router.push("/skills");
    router.refresh();
  }

  return (
    <form
      className="mx-auto max-w-3xl space-y-6 pb-40"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !problems.length) void save();
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "s") {
          e.preventDefault();
          if (dirty && !busy && !problems.length) void save();
        }
      }}
    >
      <div className="sticky top-2 z-10 flex items-center gap-3 rounded-card border border-line bg-surface-2/90 px-4 py-2.5 backdrop-blur">
        <Link href="/skills" className="text-caption text-ink-muted hover:text-ink">
          ‹ Skills
        </Link>
        <span className="font-mono text-caption text-accent-strong">/{f.command}</span>
        <span className="ml-auto truncate text-caption text-ink-faint">
          {error ? <span className="text-danger">{error}</span> : dirty && problems.length ? <span className="text-warning">{problems[0]}</span> : dirty ? "Unsaved changes" : note}
        </span>
        <IconButton icon="trash" label="Delete skill" tip="bottom" variant="ghost" onClick={remove} disabled={busy} />
        <Button type="submit" variant="primary" size="sm" busy={busy} disabled={!dirty || busy || problems.length > 0}>
          Save
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
        <Field label="Name">
          <Input
            value={f.name}
            maxLength={80}
            onChange={(e) => {
              const name = e.target.value;
              // The command follows the name until you change it yourself.
              setF((x) => ({ ...x, name, command: x.command === commandFrom(x.name) ? commandFrom(name) : x.command }));
              setNote(null);
            }}
          />
        </Field>
        <Field label="Command" hint="Type it after / in the chat">
          <Input value={f.command} maxLength={40} onChange={(e) => set("command", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} className="font-mono" />
        </Field>
      </div>
      <Field label="What it's for" hint="The assistant reads this too.">
        <Textarea rows={2} maxLength={500} value={f.description} onChange={(e) => set("description", e.target.value)} />
      </Field>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-body font-semibold">Steps</h2>
          <p className="text-right text-caption text-ink-faint">In order. Anything that costs money still waits for your approval on its quote.</p>
        </div>
        <ol className="space-y-3">
          {f.steps.map((s, i) => (
            <li key={i} className={cn("space-y-2 rounded-card border p-3", CHECK_STYLE[s.check])}>
              <div className="flex items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/[0.08] font-mono text-micro text-ink">{i + 1}</span>
                <Select aria-label={`Step ${i + 1}: checkpoint`} value={s.check} onChange={(e) => setStep(i, { check: e.target.value as SkillCheck })} className="w-44">
                  {SKILL_CHECKS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
                <span className="hidden min-w-0 flex-1 truncate text-micro text-ink-faint sm:block">{SKILL_CHECKS.find((c) => c.value === s.check)?.hint}</span>
                <span className="ml-auto flex gap-0.5">
                  <IconButton icon="chevronUp" label="Move up" tip="bottom" variant="ghost" size="sm" disabled={i === 0} onClick={() => move(i, -1)} />
                  <IconButton icon="chevronDown" label="Move down" tip="bottom" variant="ghost" size="sm" disabled={i === f.steps.length - 1} onClick={() => move(i, 1)} />
                  <IconButton icon="x" label="Remove step" tip="bottom" variant="ghost" size="sm" onClick={() => set("steps", f.steps.filter((_, j) => j !== i))} />
                </span>
              </div>
              <Textarea
                aria-label={`Step ${i + 1}`}
                rows={3}
                maxLength={4000}
                value={s.text}
                placeholder="What the assistant does in this step, as you'd tell a colleague."
                onChange={(e) => setStep(i, { text: e.target.value })}
              />
            </li>
          ))}
        </ol>
        <Button variant="outline" size="sm" icon="plus" disabled={f.steps.length >= MAX_SKILL_STEPS} onClick={() => set("steps", [...f.steps, { text: "", check: "none" }])}>
          Add step
        </Button>
      </section>
    </form>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import type { Recipe } from "@/lib/apps";
import type { AssetView, GenerationView } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { GenerationCard } from "../../generation-card";
import { useGenerationStreams } from "../../use-generation-streams";
import { Card, Chip, EmptyState, Icon, IconButton, Input, Notice, Section, Select, Slider, Spinner, Textarea, coverFor, iconButtonClass } from "@/components/ui";

type CharacterOpt = { id: string; name: string; coverUrl: string | null };
type StepInfo = { id: string; type: "image" | "video" | "talk"; modelName: string | null; estMicros: number };

export function AppRunner({
  recipe,
  steps,
  images,
  characters,
  initial,
}: {
  recipe: Recipe;
  steps: StepInfo[];
  images: AssetView[];
  characters: CharacterOpt[];
  initial: GenerationView[];
}) {
  const { items, add } = useGenerationStreams(initial);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(recipe.inputs.map((i) => [i.id, i.type === "choice" ? i.options[0].value : i.type === "text" ? (i.default ?? "") : ""])),
  );
  const [picked, setPicked] = useState<Record<string, AssetView>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = steps.every((s) => s.modelName);
  const total = steps.reduce((s, x) => s + x.estMicros, 0);
  const set = (id: string, v: string) => setValues((prev) => ({ ...prev, [id]: v }));

  function pick(id: string, a: AssetView) {
    setPicked((p) => ({ ...p, [id]: a }));
    set(id, a.id);
  }

  async function upload(id: string, file: File) {
    setBusy(id);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body });
      const data = await res.json();
      if (res.ok) pick(id, data.asset);
      else setError(data.error ?? "Upload failed");
    } catch {
      setError("Upload failed. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy("run");
    setError(null);
    try {
      const res = await fetch(`/api/apps/${recipe.slug}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values }),
      });
      const data = await res.json();
      if (!res.ok) setError(data.error ?? "Couldn't start the app");
      else (data.generations as GenerationView[]).forEach(add);
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const missingRequired = recipe.inputs.some((i) => !("optional" in i && i.optional) && !values[i.id]?.trim());

  return (
    <div className="space-y-(--space-section)">
      <Card surface="glass">
        <form onSubmit={run} className="space-y-6">
          {recipe.inputs.map((input) => (
            <div key={input.id} className="space-y-2">
              <p className="text-caption font-medium text-ink-muted">{input.label}</p>
              {input.type === "image" && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    {picked[input.id] && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={picked[input.id].url} alt={input.label} className="size-16 rounded-control object-cover ring-2 ring-accent ring-offset-2 ring-offset-surface-2" />
                    )}
                    <label data-tip={busy === input.id ? "Uploading…" : "Upload"} className={`${iconButtonClass()} cursor-pointer`}>
                      {busy === input.id ? <Spinner className="size-[18px]" /> : <Icon name="upload" className="size-[18px]" />}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        aria-label={busy === input.id ? "Uploading…" : "Upload"}
                        className="sr-only"
                        onChange={(e) => e.target.files?.[0] && upload(input.id, e.target.files[0])}
                      />
                    </label>
                  </div>
                  <ul className="flex flex-wrap gap-1.5">
                    {images.slice(0, 14).map((a) => (
                      <li key={a.id}>
                        <button
                          type="button"
                          onClick={() => pick(input.id, a)}
                          aria-label={`Use for ${input.label}`}
                          className={`block overflow-hidden rounded-chip transition-opacity duration-(--dur-fast) ${values[input.id] === a.id ? "ring-2 ring-accent" : "opacity-60 hover:opacity-100"}`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={a.url} alt="" className="size-11 object-cover" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  {input.help && <p className="text-caption text-ink-faint">{input.help}</p>}
                </>
              )}
              {input.type === "choice" && <ChoiceInput input={input} value={values[input.id]} onChange={(v) => set(input.id, v)} />}
              {input.type === "character" && (
                <>
                  {characters.length === 0 && (
                    <p className="text-body text-ink-muted">
                      No characters yet.{" "}
                      <Link href="/characters" className="text-accent-strong underline underline-offset-2 hover:text-ink">
                        Make one first
                      </Link>
                      .
                    </p>
                  )}
                  <ul className="flex flex-wrap gap-2">
                    {characters.map((c) => (
                      <li key={c.id}>
                        <Chip selected={values[input.id] === c.id} onClick={() => set(input.id, c.id)} className="h-9 pl-1">
                          {c.coverUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={c.coverUrl} alt="" className="size-7 rounded-full object-cover" />
                          ) : (
                            <span className="size-7 rounded-full" style={{ backgroundImage: coverFor(c.id) }} />
                          )}
                          {c.name}
                        </Chip>
                      </li>
                    ))}
                  </ul>
                  {input.help && <p className="text-caption text-ink-faint">{input.help}</p>}
                </>
              )}
              {input.type === "text" &&
                (input.multiline ? (
                  <Textarea value={values[input.id]} onChange={(e) => set(input.id, e.target.value)} maxLength={input.maxLength} placeholder={input.placeholder} aria-label={input.label} rows={5} />
                ) : (
                  <Input value={values[input.id]} onChange={(e) => set(input.id, e.target.value)} maxLength={input.maxLength} placeholder={input.placeholder} aria-label={input.label} />
                ))}
            </div>
          ))}

          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <p className="text-caption text-ink-muted">
              {steps.map((s, i) => (
                <span key={s.id}>
                  {i > 0 && " → "}
                  {s.type === "talk" ? "talking clip" : s.type} ({s.modelName ?? "not set up"})
                </span>
              ))}
            </p>
            <span className="ml-auto font-mono text-body tabular-nums text-ink-muted">{ready ? `≈ ${formatUsd(total)}` : ""}</span>
            <IconButton
              type="submit"
              icon="play"
              variant="flare"
              size="lg"
              label={busy === "run" ? "Starting…" : "Run"}
              busy={busy === "run"}
              disabled={!ready || busy !== null || missingRequired}
            />
          </div>
          {!ready && <Notice tone="warning">A model this app needs isn&apos;t set up. Check the Keys page.</Notice>}
          {error && <Notice tone="danger">{error}</Notice>}
        </form>
      </Card>

      <Section title={`Recent ${recipe.name} results`}>
        {items.length === 0 && <EmptyState icon="apps" title="Nothing yet." />}
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((g) => (
            <GenerationCard key={g.id} g={g} />
          ))}
        </ul>
      </Section>
    </div>
  );
}

type ChoiceDef = Extract<Recipe["inputs"][number], { type: "choice" }>;

/** A choice, shown the way its Form field's type says: dropdown, buttons, checkbox or slider. */
function ChoiceInput({ input, value, onChange }: { input: ChoiceDef; value: string; onChange: (v: string) => void }) {
  const { options } = input;
  if (input.display === "dropdown") {
    return (
      <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={input.label}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    );
  }
  if (input.display === "checkbox") {
    // On/off settings: "true" is ticked, "false" isn't (else the first and second options).
    const on = options.find((o) => o.value === "true") ?? options[0];
    const off = options.find((o) => o.value === "false") ?? options.find((o) => o !== on) ?? on;
    return (
      <label className="flex items-center gap-2.5 text-body text-ink-soft">
        <input type="checkbox" checked={value === on.value} disabled={on === off} onChange={(e) => onChange(e.target.checked ? on.value : off.value)} className="size-4 accent-accent" />
        {value === on.value ? on.label : off.label}
      </label>
    );
  }
  if (input.display === "slider") {
    // Steps through the offered values in order, smallest first.
    const sorted = [...options].sort((a, b) => Number(a.value) - Number(b.value));
    const i = Math.max(0, sorted.findIndex((o) => o.value === value));
    return (
      <div className="flex items-center gap-3">
        <Slider min={0} max={sorted.length - 1} step={1} value={i} onChange={(e) => onChange(sorted[Number(e.target.value)].value)} aria-label={input.label} aria-valuetext={sorted[i].label} className="max-w-sm" />
        <span className="min-w-12 font-mono text-body tabular-nums text-ink-soft">{sorted[i].label}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <Chip key={o.value} selected={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </Chip>
      ))}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useState } from "react";
import type { Recipe } from "@/lib/apps";
import type { AssetView, GenerationView } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { GenerationCard } from "../../generation-card";
import { useGenerationStreams } from "../../use-generation-streams";

const field = "w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm outline-none focus:border-white/40";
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
    <div className="space-y-8">
      <form onSubmit={run} className="space-y-5 rounded-xl border border-white/10 bg-white/5 p-5">
        {recipe.inputs.map((input) => (
          <div key={input.id} className="space-y-2">
            <p className="text-sm text-white/80">{input.label}</p>
            {input.type === "image" && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {picked[input.id] && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={picked[input.id].url} alt={input.label} className="h-16 w-16 rounded object-cover ring-2 ring-white" />
                  )}
                  <label className="cursor-pointer rounded-md border border-white/15 px-2 py-1 text-xs hover:bg-white/10">
                    {busy === input.id ? "Uploading…" : "Upload"}
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(input.id, e.target.files[0])} />
                  </label>
                </div>
                <ul className="flex flex-wrap gap-1.5">
                  {images.slice(0, 14).map((a) => (
                    <li key={a.id}>
                      <button type="button" onClick={() => pick(input.id, a)} aria-label={`Use for ${input.label}`} className={`block overflow-hidden rounded ${values[input.id] === a.id ? "ring-2 ring-white" : "opacity-70 hover:opacity-100"}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={a.url} alt="" className="h-11 w-11 object-cover" />
                      </button>
                    </li>
                  ))}
                </ul>
                {input.help && <p className="text-xs text-white/40">{input.help}</p>}
              </>
            )}
            {input.type === "choice" && <ChoiceInput input={input} value={values[input.id]} onChange={(v) => set(input.id, v)} />}
            {input.type === "character" && (
              <>
                {characters.length === 0 && (
                  <p className="text-sm text-white/50">
                    No characters yet.{" "}
                    <Link href="/characters" className="underline hover:text-white">
                      Make one first
                    </Link>
                    .
                  </p>
                )}
                <ul className="flex flex-wrap gap-2">
                  {characters.map((c) => (
                    <li key={c.id}>
                      <button type="button" onClick={() => set(input.id, c.id)} aria-pressed={values[input.id] === c.id} className={`flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-sm ${values[input.id] === c.id ? "border-white bg-white text-black" : "border-white/15 text-white/70 hover:bg-white/10"}`}>
                        {c.coverUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={c.coverUrl} alt="" className="h-7 w-7 rounded-full object-cover" />
                        ) : (
                          <span className="h-7 w-7 rounded-full bg-white/10" />
                        )}
                        {c.name}
                      </button>
                    </li>
                  ))}
                </ul>
                {input.help && <p className="text-xs text-white/40">{input.help}</p>}
              </>
            )}
            {input.type === "text" &&
              (input.multiline ? (
                <textarea value={values[input.id]} onChange={(e) => set(input.id, e.target.value)} maxLength={input.maxLength} placeholder={input.placeholder} aria-label={input.label} rows={5} className={`${field} resize-y`} />
              ) : (
                <input value={values[input.id]} onChange={(e) => set(input.id, e.target.value)} maxLength={input.maxLength} placeholder={input.placeholder} aria-label={input.label} className={field} />
              ))}
          </div>
        ))}

        <div className="flex flex-wrap items-center gap-3 border-t border-white/10 pt-4">
          <p className="text-xs text-white/50">
            {steps.map((s, i) => (
              <span key={s.id}>
                {i > 0 && " → "}
                {s.type === "talk" ? "talking clip" : s.type} ({s.modelName ?? "not set up"})
              </span>
            ))}
          </p>
          <span className="ml-auto text-sm text-white/60">{ready ? `≈ ${formatUsd(total)}` : ""}</span>
          <button disabled={!ready || busy !== null || missingRequired} className="rounded-lg bg-white px-4 py-2 font-medium text-black disabled:opacity-50">
            {busy === "run" ? "Starting…" : "Run"}
          </button>
        </div>
        {!ready && <p className="text-sm text-amber-300">A model this app needs isn&apos;t set up. Check the Keys page.</p>}
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </form>

      <section className="space-y-3">
        <h3 className="text-sm font-medium text-white/70">Recent {recipe.name} results</h3>
        {items.length === 0 && <p className="text-sm text-white/40">Nothing yet.</p>}
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((g) => (
            <GenerationCard key={g.id} g={g} />
          ))}
        </ul>
      </section>
    </div>
  );
}

type ChoiceDef = Extract<Recipe["inputs"][number], { type: "choice" }>;

/** A choice, shown the way its Form field's type says: dropdown, buttons, checkbox or slider. */
function ChoiceInput({ input, value, onChange }: { input: ChoiceDef; value: string; onChange: (v: string) => void }) {
  const { options } = input;
  if (input.display === "dropdown") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={input.label} className={field}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (input.display === "checkbox") {
    // On/off settings: "true" is ticked, "false" isn't (else the first and second options).
    const on = options.find((o) => o.value === "true") ?? options[0];
    const off = options.find((o) => o.value === "false") ?? options.find((o) => o !== on) ?? on;
    return (
      <label className="flex items-center gap-2 text-sm text-white/80">
        <input type="checkbox" checked={value === on.value} disabled={on === off} onChange={(e) => onChange(e.target.checked ? on.value : off.value)} className="size-4" />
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
        <input type="range" min={0} max={sorted.length - 1} step={1} value={i} onChange={(e) => onChange(sorted[Number(e.target.value)].value)} aria-label={input.label} aria-valuetext={sorted[i].label} className="w-full max-w-sm" />
        <span className="min-w-12 text-sm tabular-nums text-white/80">{sorted[i].label}</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)} aria-pressed={value === o.value} className={`rounded-full border px-3 py-1 text-sm ${value === o.value ? "border-white bg-white text-black" : "border-white/15 text-white/70 hover:bg-white/10"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

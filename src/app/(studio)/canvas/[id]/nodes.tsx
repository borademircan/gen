"use client";

import { Handle, Position, useEdges, useNodes, useReactFlow, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { FIELD_TYPES, fieldTypeOf, fieldTypesFor, hiddenInputs, INPUTS, linesToOptions, outputIndex, sliderValues, OUTPUT, outputOf, SET_PREFIX, SETTINGS, settingOf, type FieldType, type NodeType, type PortType, type SettingKind } from "@/lib/graph-ports";
import type { AssetView, GenerationView } from "@/lib/generations";
import { formatUsd, IMAGE_ASPECT_LABELS, IMAGE_SIZE_LABELS, type ImageSize } from "@/lib/pricing";
import type { LoraHit, LoraSource } from "@/lib/loras";
import { EXTRA_LORA_SCALE_CHOICES, LORA_SCALE_CHOICES } from "@/lib/providers/types";
import { durationOptions, imageSettings, MUSIC_LENGTHS, NODE_LABELS, settingChoices, videoSettings, type AvatarOpt, type CanvasModels, type CharacterOpt, type Choice, type NodeData } from "./types";

// ---------- Shared state for every node ----------

export type RunMode = "node" | "from";
type CanvasCtx = {
  models: CanvasModels;
  characters: CharacterOpt[];
  images: AssetView[];
  results: Record<string, GenerationView>;
  update: (id: string, patch: NodeData) => void;
  run: (id: string, mode: RunMode) => void;
  addImage: (a: AssetView) => void;
  audios: AssetView[];
  addAudio: (a: AssetView) => void;
  videos: AssetView[];
  avatars: AvatarOpt[];
  busy: boolean;
};
export const CanvasContext = createContext<CanvasCtx | null>(null);
function useCanvas() {
  const c = useContext(CanvasContext);
  if (!c) throw new Error("CanvasContext missing");
  return c;
}

export const PORT_COLORS: Record<PortType, string> = {
  text: "#fbbf24",
  image: "#38bdf8",
  video: "#a78bfa",
  audio: "#2dd4bf",
  character: "#34d399",
  lora: "#f472b6",
  setting: "#fb923c",
};

const field = "nodrag w-full rounded-md border border-white/15 bg-black/40 px-2 py-1 text-xs text-white";
const area = `${field} nowheel resize-y`;

// ---------- Frame: title, ports, result ----------

function Shell({ id, type, out = OUTPUT[type], hide = [], children }: { id: string; type: NodeType; out?: PortType; /** input ports not offered with the current settings */ hide?: string[]; children: React.ReactNode }) {
  const { run, busy } = useCanvas();
  const { deleteElements } = useReactFlow();
  const update = useUpdateNodeInternals();
  const inputs = Object.entries(INPUTS[type]).filter(([port]) => !hide.includes(port));
  const hidden = hide.join(",");
  // Ports come and go with the model; React Flow has to measure them again.
  useEffect(() => update(id), [hidden, out, id, update]);
  const generates = ["image", "video", "talk", "read", "voice", "music", "inpaint", "join", "write", "bridge", "train"].includes(type);
  return (
    <div className="w-72 rounded-xl border border-white/15 bg-neutral-900 text-white shadow-xl">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
        <p className="text-xs font-semibold">{NODE_LABELS[type]}</p>
        <div className="flex items-center gap-1">
          {generates && (
            <>
            <button
              onClick={() => run(id, "node")}
              disabled={busy}
              title="Run this node (and anything it needs that hasn't run yet)"
              className="nodrag rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-white/80 hover:bg-white/10 disabled:opacity-40"
            >
              Run
            </button>
            <button
              onClick={() => run(id, "from")}
              disabled={busy}
              title="Run this node and everything after it"
              className="nodrag rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-white/80 hover:bg-white/10 disabled:opacity-40"
            >
              Run from here
            </button>
            </>
          )}
          <button
            onClick={() => void deleteElements({ nodes: [{ id }] })}
            title="Remove this node (and its connections)"
            aria-label="Remove node"
            className="nodrag ml-0.5 flex size-5 items-center justify-center rounded text-sm leading-none text-white/40 hover:bg-red-500 hover:text-white"
          >
            ×
          </button>
        </div>
      </div>

      {inputs.length > 0 && (
        <div className="space-y-1 pt-2">
          {inputs.map(([port, def]) => (
            <div key={port} className="relative px-3 text-[10px] text-white/60">
              <Handle type="target" position={Position.Left} id={port} style={{ background: PORT_COLORS[def.type], width: 10, height: 10 }} />
              {def.label}
              {def.max > 1 ? <span className="text-white/30"> (up to {def.max})</span> : null}
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2 p-3">{children}</div>
      {generates && <Result id={id} />}

      <div className="relative border-t border-white/10 px-3 py-1.5 text-right text-[10px] text-white/60">
        {out}
        <Handle type="source" position={Position.Right} id={out} style={{ background: PORT_COLORS[out], width: 10, height: 10 }} />
      </div>
    </div>
  );
}

function Result({ id }: { id: string }) {
  const { results } = useCanvas();
  const g = results[id];
  if (!g) return null;
  const a = g.assets[0];
  const shape = a?.width && a.height ? { aspectRatio: `${a.width} / ${a.height}` } : undefined;
  return (
    <div className="space-y-1 border-t border-white/10 p-3">
      {a?.type === "image" && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={a.url} alt="" style={shape} className="max-h-48 w-full rounded bg-black object-contain" />
      )}
      {a?.type === "video" && <video src={`${a.url}#t=0.1`} controls muted playsInline style={shape} className="nodrag max-h-48 w-full rounded bg-black" />}
      {g.assets
        .filter((x) => x.type === "audio")
        .map((x, i, all) => (
          <div key={x.id}>
            {all.length > 1 && <p className="text-[10px] text-white/40">Take {i + 1}</p>}
            <audio src={x.url} controls className="nodrag w-full" />
          </div>
        ))}
      {typeof g.inputs.outputText === "string" && <ReadText text={g.inputs.outputText} />}
      <p className={`text-[10px] ${g.status === "failed" ? "text-red-400" : g.status === "succeeded" ? "text-emerald-400" : "text-amber-300"}`}>
        {g.status === "succeeded" ? "Done" : g.status === "failed" ? "Failed" : `${g.status[0].toUpperCase()}${g.status.slice(1)}…`}
        {g.error ? `: ${g.error}` : ""}
      </p>
      <p className="flex justify-between text-[10px] text-white/40">
        <span>{g.costMicros != null ? formatUsd(g.costMicros) : `≈ ${formatUsd(g.estCostMicros)}`}</span>
        <Link href={`/library/${g.id}`} className="nodrag underline hover:text-white">
          Open
        </Link>
      </p>
    </div>
  );
}

/** What a Read image node wrote, with a copy button. */
function ReadText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1">
      <p className="nodrag nowheel max-h-40 cursor-text select-text overflow-y-auto whitespace-pre-wrap rounded bg-black/40 px-2 py-1.5 text-xs text-white/90">{text}</p>
      <button
        onClick={() => void navigator.clipboard.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
        className="nodrag text-[10px] text-white/50 underline hover:text-white"
      >
        {copied ? "Copied" : "Copy text"}
      </button>
    </div>
  );
}

function ModelSelect({ value, models, onChange }: { value: string; models: CanvasModels["image"]; onChange: (id: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={field}>
      {!models.some((m) => m.id === value) && <option value={value}>{value ? `${value} (not set up)` : "Pick a model"}</option>}
      {models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
          {m.tier === "premium" ? " · premium" : ""}
        </option>
      ))}
    </select>
  );
}

/** Marks a Text, Image or Character node as a field the app asks for, when this board is saved as an app. */
function AskWhenRun({ id, data, kind }: { id: string; data: NodeData; kind: "text" | "image" | "character" }) {
  const { update } = useCanvas();
  const ask = Boolean(data.ask);
  return (
    <div className="space-y-1 border-t border-white/10 pt-2">
      <label className="nodrag flex items-center gap-2 text-[10px] text-white/70" title="When this board is saved as an app, the app asks for this">
        <input type="checkbox" checked={ask} onChange={(e) => update(id, { ask: e.target.checked, label: data.label ?? (kind === "image" ? "Photo" : kind === "character" ? "Character" : "Text") })} />
        Ask when run (as an app)
      </label>
      {ask && (
        <input
          value={String(data.label ?? "")}
          onChange={(e) => update(id, { label: e.target.value })}
          placeholder="Field label, e.g. Product photo"
          maxLength={60}
          className={field}
        />
      )}
    </div>
  );
}

/**
 * One node setting, with a handle on the node's left edge that a Form field can connect to.
 * While a field is connected, the field sets it (its pick is shown instead of the control).
 */
function SettingRow({ id, type, k, children }: { id: string; type: NodeType; k: string; children: React.ReactNode }) {
  const edges = useEdges();
  const nodes = useNodes();
  const label = SETTINGS[type]?.[k]?.label ?? k;
  const edge = edges.find((e) => e.target === id && e.targetHandle === `${SET_PREFIX}${k}`);
  const src = edge ? nodes.find((n) => n.id === edge.source) : undefined;
  const fieldName = String(src?.data.label || "Form field");
  const options = Array.isArray(src?.data.options) ? (src.data.options as Choice[]) : [];
  const picked = options.find((o) => o.value === src?.data.value)?.label ?? String(src?.data.value ?? "");
  return (
    <div className="relative -mx-3 flex items-center gap-2 px-3">
      <Handle type="target" position={Position.Left} id={`${SET_PREFIX}${k}`} title={`Connect a Form field to let the app ask for the ${label.toLowerCase()}`} style={{ background: PORT_COLORS.setting, width: 8, height: 8 }} />
      <span className="w-14 shrink-0 text-[10px] text-white/50">{label}</span>
      <div className="min-w-0 flex-1">
        {src ? (
          <p className="truncate rounded-md border border-dashed border-orange-400/50 px-2 py-1 text-[10px] text-orange-200" title={`Set by the form field “${fieldName}”`}>
            {fieldName}: {picked || "—"}
          </p>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

// ---------- Node types ----------

/**
 * Form field: a choice the app asks for (model, ratio, duration, voice…). Connect its output to
 * a setting's handle; tick the options to offer. On the board itself, its pick is used.
 */
export function FieldNode({ id, data }: P) {
  const { models, update } = useCanvas();
  const { setEdges } = useReactFlow();
  const updateInternals = useUpdateNodeInternals();
  const edges = useEdges();
  const nodes = useNodes();
  const fieldType = fieldTypeOf(data);
  const isText = FIELD_TYPES[fieldType].text;
  // "My own values": typed options or a slider range, put out as text instead of filling a setting.
  const custom = data.custom === true && !isText;
  const out = outputOf("field", data);
  const saved = Array.isArray(data.options) ? (data.options as Choice[]) : [];
  const range = (data.range as { min: number; max: number; step: number } | undefined) ?? DEFAULT_RANGE;
  // Typed options and range boxes keep what's typed (blank lines, a lone "-") until it makes sense.
  const [draft, setDraft] = useState(() => saved.map((o) => o.label).join("\n"));
  const [box, setBox] = useState(() => ({ min: String(range.min), max: String(range.max), step: String(range.step) }));
  const targets = edges.filter((e) => e.source === id && settingOf(e.targetHandle)).map((e) => ({ key: settingOf(e.targetHandle)!, node: nodes.find((x) => x.id === e.target) }));
  // Which types fit what's connected (a checkbox for on/off settings, a slider for numbers); all until connected.
  const kinds = targets.map(({ key, node }) => (node ? SETTINGS[node.type as NodeType]?.[key]?.kind : undefined)).filter((k): k is SettingKind => Boolean(k));
  const allowed = custom ? fieldTypesFor([], true) : kinds.length ? fieldTypesFor(kinds) : (Object.keys(FIELD_TYPES) as FieldType[]);
  const misfit = !allowed.includes(fieldType);
  useEffect(() => {
    if (misfit) update(id, { fieldType: "dropdown" });
  }, [misfit, id, update]);
  // The output dot changes between "setting" and "text" with the type.
  useEffect(() => updateInternals(id), [out, id, updateInternals]);

  /** Options and start value for a custom field of type t. */
  function customValues(t: FieldType, r = range) {
    const options = t === "slider" ? sliderValues(r) : linesToOptions(draft);
    const value = options.some((o) => o.value === data.value) ? String(data.value) : (options[0]?.value ?? "");
    return { options, value };
  }

  function setType(t: FieldType) {
    const toText = FIELD_TYPES[t].text;
    // Whether the field puts out text decides what its dot connects to; when that changes, the connections go.
    if ((toText || custom) !== (isText || custom)) setEdges((es) => es.filter((e) => e.source !== id));
    if (toText !== isText) update(id, { fieldType: t, options: [], value: "" });
    else if (custom) update(id, { fieldType: t, ...(t === "slider" ? { range } : {}), ...customValues(t) });
    else update(id, { fieldType: t });
  }

  function setCustom(on: boolean) {
    // Settings and prompts take different dots, so switching drops the connections.
    setEdges((es) => es.filter((e) => e.source !== id));
    const t: FieldType = on && fieldType === "checkbox" ? "dropdown" : fieldType;
    setDraft("");
    update(id, { custom: on, fieldType: t, ...(on && t === "slider" ? { range, options: sliderValues(range), value: sliderValues(range)[0]?.value ?? "" } : { options: [], value: "" }) });
  }

  function setLines(text: string) {
    setDraft(text);
    const options = linesToOptions(text);
    update(id, { options, value: options.some((o) => o.value === data.value) ? data.value : (options[0]?.value ?? "") });
  }

  function setRange(k: "min" | "max" | "step", v: string) {
    const next = { ...box, [k]: v };
    setBox(next);
    const r = { min: Number(next.min), max: Number(next.max), step: Number(next.step) };
    if (![r.min, r.max, r.step].every((n) => v.trim() !== "" && Number.isFinite(n)) || !(r.step > 0) || r.max < r.min) return;
    update(id, { range: r, ...customValues("slider", r) });
  }

  const typePicker = (
    <label className="block space-y-0.5 text-[10px] text-white/50">
      <span>Type</span>
      <select value={fieldType} onChange={(e) => setType(e.target.value as FieldType)} className={field}>
        {allowed.map((t) => (
          <option key={t} value={t}>
            {FIELD_TYPES[t].label}
          </option>
        ))}
      </select>
    </label>
  );

  const lists = targets.map(({ key, node }) => (node ? settingChoices(node.type, node.data as NodeData, key, models) : []));
  // Until a pick is made, the field starts on the setting's own value.
  const own = targets[0]?.node ? String(targets[0].node.data[targets[0].key] ?? "") : "";
  // Connected to several settings: only the values all of them take.
  const choices = lists.length ? lists.reduce((a, b) => a.filter((x) => b.some((y) => y.value === x.value))) : [];
  const ticked = choices.filter((c) => saved.some((o) => o.value === c.value));
  const offered = custom ? saved : ticked.length ? ticked : choices; // a newly connected field offers everything
  const value = offered.some((o) => o.value === data.value) ? String(data.value) : offered.some((o) => o.value === own) ? own : (offered[0]?.value ?? "");
  const stale = !custom && choices.length > 0 && (JSON.stringify(offered) !== JSON.stringify(saved) || value !== data.value);
  useEffect(() => {
    if (stale) update(id, { options: offered, value });
  }, [stale, id, offered, value, update]);

  function toggle(c: Choice, on: boolean) {
    const next = choices.filter((x) => (x.value === c.value ? on : offered.some((o) => o.value === x.value)));
    if (!next.length) return; // keep at least one
    update(id, { options: next, value: next.some((o) => o.value === value) ? value : next[0].value });
  }

  if (isText) {
    const max = fieldType === "textarea" ? 2000 : 500;
    return (
      <Shell id={id} type="field" out={out}>
        <input value={String(data.label ?? "")} onChange={(e) => update(id, { label: e.target.value })} placeholder="Label in the app, e.g. Your idea" maxLength={60} className={field} />
        {typePicker}
        <input value={String(data.placeholder ?? "")} onChange={(e) => update(id, { placeholder: e.target.value })} placeholder="Hint inside the box (optional)" maxLength={200} className={field} />
        <label className="block space-y-0.5 text-[10px] text-white/50">
          <span>Starts with (the app&apos;s default; also used when you run the board)</span>
          {fieldType === "textarea" ? (
            <textarea value={String(data.value ?? "")} onChange={(e) => update(id, { value: e.target.value })} rows={3} maxLength={max} className={area} />
          ) : (
            <input value={String(data.value ?? "")} onChange={(e) => update(id, { value: e.target.value })} maxLength={max} className={field} />
          )}
        </label>
        <p className="text-[10px] leading-snug text-white/40">Connect the yellow dot on the right to a Prompt or Script. A prompt gets “Label: your text”; a script gets just the text.</p>
      </Shell>
    );
  }

  const startsWith = (
    <label className="block space-y-0.5 text-[10px] text-white/50">
      <span>Starts with (also used when you run the board)</span>
      <select value={value} onChange={(e) => update(id, { value: e.target.value })} className={field}>
        {offered.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <Shell id={id} type="field" out={out}>
      <input value={String(data.label ?? "")} onChange={(e) => update(id, { label: e.target.value })} placeholder="Label in the app, e.g. Aspect ratio" maxLength={60} className={field} />
      {typePicker}
      <label className="block space-y-0.5 text-[10px] text-white/50">
        <span>Values</span>
        <select value={custom ? "own" : "setting"} onChange={(e) => setCustom(e.target.value === "own")} className={field}>
          <option value="setting">From a connected setting</option>
          <option value="own">My own</option>
        </select>
      </label>
      {custom ? (
        <>
          {fieldType === "slider" ? (
            <div className="grid grid-cols-3 gap-1">
              {(["min", "max", "step"] as const).map((k) => (
                <label key={k} className="block space-y-0.5 text-[10px] capitalize text-white/50">
                  <span>{k}</span>
                  <input type="number" value={box[k]} onChange={(e) => setRange(k, e.target.value)} className={field} />
                </label>
              ))}
            </div>
          ) : (
            <label className="block space-y-0.5 text-[10px] text-white/50">
              <span>Options, one per line</span>
              <textarea value={draft} onChange={(e) => setLines(e.target.value)} rows={4} placeholder={"Sunny beach\nRainy city\nSnowy forest"} className={`nodrag nowheel ${area}`} />
            </label>
          )}
          {offered.length > 0 ? startsWith : <p className="text-[10px] text-amber-300/80">{fieldType === "slider" ? "Max must be at least min, and step above 0." : "Add at least one option."}</p>}
          {fieldType === "slider" && offered.length === 100 && <p className="text-[10px] text-white/40">The slider stops at 100 notches.</p>}
          <p className="text-[10px] leading-snug text-white/40">Connect the yellow dot on the right to a Prompt or Script. A prompt gets “Label: your pick”; a script gets just the pick.</p>
        </>
      ) : choices.length === 0 ? (
        <p className="text-[10px] leading-snug text-white/40">
          Connect the orange dot on the right to a setting&apos;s orange dot (model, ratio, duration, voice…). When the board is saved as an app, the app asks for this choice.
        </p>
      ) : (
        <>
          <p className="text-[10px] text-white/50">Offer in the app</p>
          <ul className="nodrag nowheel max-h-40 space-y-0.5 overflow-y-auto">
            {choices.map((c) => (
              <li key={c.value}>
                <label className="flex items-center gap-2 text-xs text-white/80">
                  <input type="checkbox" checked={offered.some((o) => o.value === c.value)} onChange={(e) => toggle(c, e.target.checked)} />
                  {c.label}
                </label>
              </li>
            ))}
          </ul>
          {startsWith}
        </>
      )}
    </Shell>
  );
}

const DEFAULT_RANGE = { min: 1, max: 10, step: 1 };

type P = NodeProps & { data: NodeData };

export function TextNode({ id, data }: P) {
  const { update } = useCanvas();
  return (
    <Shell id={id} type="text">
      <textarea value={String(data.text ?? "")} onChange={(e) => update(id, { text: e.target.value })} rows={3} placeholder="Words to add to a prompt or script" className={area} />
      <AskWhenRun id={id} data={data} kind="text" />
    </Shell>
  );
}

export function ImageAssetNode({ id, data }: P) {
  const { images, update, addImage } = useCanvas();
  const [picking, setPicking] = useState(!data.assetId);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const chosen = images.find((a) => a.id === data.assetId);

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/uploads", { method: "POST", body: form });
    const body = (await res.json().catch(() => ({}))) as { asset?: AssetView; error?: string };
    setUploading(false);
    if (!res.ok || !body.asset) return setError(body.error ?? "Upload failed");
    addImage(body.asset);
    update(id, { assetId: body.asset.id });
    setPicking(false);
  }

  return (
    <Shell id={id} type="image-asset">
      {chosen && !picking ? (
        <button onClick={() => setPicking(true)} className="nodrag block w-full" title="Change image">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={chosen.url} alt="" className="max-h-48 w-full rounded bg-black object-contain" />
        </button>
      ) : (
        <div className="nodrag nowheel grid max-h-48 grid-cols-4 gap-1 overflow-y-auto">
          {images.map((a) => (
            <button key={a.id} onClick={() => (update(id, { assetId: a.id }), setPicking(false))} className="aspect-square overflow-hidden rounded hover:ring-2 hover:ring-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={a.url} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          {images.length === 0 && <p className="col-span-4 text-[10px] text-white/40">No images in the library yet.</p>}
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <button onClick={() => fileRef.current?.click()} disabled={uploading} className="nodrag text-[10px] text-white/60 underline hover:text-white disabled:opacity-50">
        {uploading ? "Uploading…" : "Upload an image"}
      </button>
      {error && <p className="text-[10px] text-red-400">{error}</p>}
      <AskWhenRun id={id} data={data} kind="image" />
    </Shell>
  );
}

export function CharacterNode({ id, data }: P) {
  const { characters, update } = useCanvas();
  const chosen = characters.find((c) => c.id === data.characterId);
  return (
    <Shell id={id} type="character">
      <select value={String(data.characterId ?? "")} onChange={(e) => update(id, { characterId: e.target.value })} className={field}>
        <option value="">Pick a character</option>
        {characters.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      {chosen?.coverUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={chosen.coverUrl} alt="" className="h-20 w-20 rounded object-cover" />
      )}
      <AskWhenRun id={id} data={data} kind="character" />
    </Shell>
  );
}

/** Picks a LoRA: search Civitai or Hugging Face, or paste a link. Feeds an Image model node. */
export function LoraNode({ id, data }: P) {
  const { update } = useCanvas();
  const [picking, setPicking] = useState(!data.url);
  const [source, setSource] = useState<LoraSource>(data.source === "huggingface" ? "huggingface" : "civitai");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<LoraHit[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function call(params: Record<string, string>) {
    setLoading(true);
    setError(null);
    const res = await fetch(`/api/loras?${new URLSearchParams(params)}`);
    const body = (await res.json().catch(() => ({}))) as { items?: LoraHit[]; next?: string | null; item?: LoraHit; error?: string };
    setLoading(false);
    if (!res.ok) {
      setError(body.error ?? "Search failed");
      return null;
    }
    return body;
  }

  async function search(more = false, src = source) {
    const body = await call({ source: src, q, ...(more && next ? { cursor: next } : {}) });
    if (!body) return;
    setHits((h) => (more && h ? [...h, ...(body.items ?? [])] : (body.items ?? [])));
    setNext(body.next ?? null);
  }

  function choose(h: LoraHit) {
    update(id, { url: h.url, name: h.name, triggerWords: h.triggerWords, source: h.source, pageUrl: h.pageUrl, preview: h.preview });
    setPicking(false);
  }

  async function addLink() {
    const body = await call({ url: link });
    if (body?.item) {
      choose(body.item);
      setLink("");
    }
  }

  const tab = (src: LoraSource, label: string) => (
    <button
      type="button"
      onClick={() => (setSource(src), setHits(null), setNext(null), void search(false, src))}
      className={`nodrag flex-1 rounded px-2 py-1 text-[10px] ${source === src ? "bg-white text-black" : "text-white/60 hover:bg-white/10"}`}
    >
      {label}
    </button>
  );

  return (
    <Shell id={id} type="lora">
      {data.url && !picking ? (
        <div className="space-y-2">
          <div className="flex gap-2">
            {typeof data.preview === "string" && data.preview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.preview} alt="" className="size-16 shrink-0 rounded bg-black object-cover" />
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="truncate text-xs font-medium" title={String(data.name ?? "")}>
                {String(data.name || "LoRA")}
              </p>
              <p className="text-[10px] text-white/40">{data.source === "civitai" ? "Civitai" : data.source === "huggingface" ? "Hugging Face" : "Link"}</p>
              <div className="flex gap-2 text-[10px]">
                {typeof data.pageUrl === "string" && data.pageUrl && (
                  <a href={data.pageUrl} target="_blank" rel="noreferrer" className="nodrag text-white/60 underline hover:text-white">
                    Page
                  </a>
                )}
                <button type="button" onClick={() => setPicking(true)} className="nodrag text-white/60 underline hover:text-white">
                  Change
                </button>
              </div>
            </div>
          </div>
          <label className="block space-y-0.5 text-[10px] text-white/50">
            <span>Trigger words (added to the prompt)</span>
            <textarea value={String(data.triggerWords ?? "")} onChange={(e) => update(id, { triggerWords: e.target.value })} rows={2} placeholder="None" className={area} />
          </label>
          <SettingRow id={id} type="lora" k="scale">
            <select
              value={Number(data.scale ?? 0.8)}
              onChange={(e) => update(id, { scale: Number(e.target.value) })}
              className={field}
              title="How strongly the LoRA is applied. Lower it if it changes the character's face."
            >
              {EXTRA_LORA_SCALE_CHOICES.map((v) => (
                <option key={v} value={v}>
                  Strength {v.toFixed(1)}
                </option>
              ))}
            </select>
          </SettingRow>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex gap-1 rounded-md border border-white/15 p-0.5">
            {tab("civitai", "Civitai")}
            {tab("huggingface", "Hugging Face")}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
            className="flex gap-1"
          >
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search FLUX LoRAs, e.g. film grain" className={field} />
            <button disabled={loading} className="nodrag rounded-md border border-white/15 px-2 text-[10px] hover:bg-white/10 disabled:opacity-40">
              Search
            </button>
          </form>
          {hits && (
            <div className="nodrag nowheel max-h-64 space-y-1 overflow-y-auto" data-testid="lora-results">
              {hits.map((h) => (
                <button key={h.id} type="button" onClick={() => choose(h)} className="flex w-full gap-2 rounded p-1 text-left hover:bg-white/10">
                  {h.preview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={h.preview} alt="" loading="lazy" className="size-12 shrink-0 rounded bg-black object-cover" />
                  ) : (
                    <span className="size-12 shrink-0 rounded bg-white/5" />
                  )}
                  <span className="min-w-0 text-[10px]">
                    <span className="block truncate text-xs text-white">{h.name}</span>
                    <span className="block truncate text-white/40">
                      {h.author ?? ""}
                      {h.downloads != null ? ` · ${h.downloads.toLocaleString()} downloads` : ""}
                      {h.sizeMB ? ` · ${h.sizeMB} MB` : ""}
                    </span>
                    {h.nsfw && <span className="text-pink-300">Adult</span>}
                  </span>
                </button>
              ))}
              {hits.length === 0 && <p className="text-[10px] text-white/40">Nothing found.</p>}
              {next && (
                <button type="button" onClick={() => void search(true)} disabled={loading} className="w-full rounded py-1 text-[10px] text-white/60 hover:bg-white/10 disabled:opacity-40">
                  More
                </button>
              )}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void addLink();
            }}
            className="flex gap-1"
          >
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="…or paste a Civitai / Hugging Face link" className={field} />
            <button disabled={loading || !link.trim()} className="nodrag rounded-md border border-white/15 px-2 text-[10px] hover:bg-white/10 disabled:opacity-40">
              Use
            </button>
          </form>
          {loading && <p className="text-[10px] text-white/40">Loading…</p>}
          {Boolean(data.url) && (
            <button type="button" onClick={() => setPicking(false)} className="nodrag text-[10px] text-white/50 underline hover:text-white">
              Keep {String(data.name || "the current LoRA")}
            </button>
          )}
        </div>
      )}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
      <p className="text-[10px] text-white/40">Connect to an Image model node set to a “FLUX + character LoRA” model (works without a character too).</p>
    </Shell>
  );
}

export function ImageNode({ id, data }: P) {
  const { models, update } = useCanvas();
  const m = models.image.find((x) => x.id === data.modelId);
  const c = m?.capabilities ?? {};
  return (
    <Shell id={id} type="image">
      <SettingRow id={id} type="image" k="modelId">
        <ModelSelect value={String(data.modelId ?? "")} models={models.image} onChange={(mid) => update(id, { modelId: mid, ...imageSettings(models.image.find((x) => x.id === mid), data) })} />
      </SettingRow>
      <textarea value={String(data.prompt ?? "")} onChange={(e) => update(id, { prompt: e.target.value })} rows={3} placeholder="Describe the image (connected text is added)" className={area} />
      {c.aspectRatios ? (
        <SettingRow id={id} type="image" k="aspectRatio">
          <select value={String(data.aspectRatio ?? "")} onChange={(e) => update(id, { aspectRatio: e.target.value })} className={field}>
            {c.aspectRatios.map((r) => (
              <option key={r} value={r}>
                {IMAGE_ASPECT_LABELS[r] ?? r}
              </option>
            ))}
          </select>
        </SettingRow>
      ) : (
        <SettingRow id={id} type="image" k="imageSize">
          <select value={String(data.imageSize ?? "")} onChange={(e) => update(id, { imageSize: e.target.value })} className={field}>
            {(c.imageSizes ?? []).map((s) => (
              <option key={s} value={s}>
                {IMAGE_SIZE_LABELS[s as ImageSize] ?? s}
              </option>
            ))}
          </select>
        </SettingRow>
      )}
      <SettingRow id={id} type="image" k="numImages">
        <select value={Number(data.numImages ?? 1)} onChange={(e) => update(id, { numImages: Number(e.target.value) })} className={field} title="Images">
          {Array.from({ length: Math.min(c.maxImages ?? 4, 4) }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              ×{n}
            </option>
          ))}
        </select>
      </SettingRow>
      {c.supportsLora && (
        <SettingRow id={id} type="image" k="loraScale">
          <select
            value={Number(data.loraScale ?? 1)}
            onChange={(e) => update(id, { loraScale: Number(e.target.value) })}
            className={field}
            title="Likeness: how strongly the character's trained LoRA is applied. Raise it if the face drifts."
          >
            {LORA_SCALE_CHOICES.map((v) => (
              <option key={v} value={v}>
                Like {v.toFixed(1)}
              </option>
            ))}
          </select>
        </SettingRow>
      )}
      {Number(data.numImages ?? 1) > 1 && <p className="text-[10px] text-white/40">The first image is passed on to connected nodes.</p>}
    </Shell>
  );
}

export function VideoNode({ id, data }: P) {
  const { models, update } = useCanvas();
  const m = models.video.find((x) => x.id === data.modelId);
  const c = m?.capabilities ?? {};
  const edges = useEdges();
  const has = (port: string) => edges.some((e) => e.target === id && e.targetHandle === port);
  // Animation splits its sound into a voice-over and background music.
  const split = Boolean(c.supportsVoiceScript);
  const voiceOver = data.voiceOver == null ? Boolean(data.generateAudio) : Boolean(data.voiceOver);
  const music = data.music == null ? Boolean(data.generateAudio) : Boolean(data.music);
  const voiceModel = models.tts.find((x) => x.id === data.voiceModelId);
  return (
    <Shell id={id} type="video" hide={hiddenInputs("video", c)}>
      <SettingRow id={id} type="video" k="modelId">
        <ModelSelect value={String(data.modelId ?? "")} models={models.video} onChange={(mid) => update(id, { modelId: mid, ...videoSettings(models.video.find((x) => x.id === mid), data) })} />
      </SettingRow>
      <textarea value={String(data.prompt ?? "")} onChange={(e) => update(id, { prompt: e.target.value })} rows={3} placeholder="Describe the motion (connected text is added)" className={area} />
      {m && (
        <SettingRow id={id} type="video" k="duration">
          <select value={Number(data.duration)} onChange={(e) => update(id, { duration: Number(e.target.value) })} className={field} title="Duration">
            {durationOptions(m).map((d) => (
              <option key={d} value={d}>
                {d} s
              </option>
            ))}
          </select>
        </SettingRow>
      )}
      {c.resolutions && (
        <SettingRow id={id} type="video" k="resolution">
          <select value={String(data.resolution ?? "")} onChange={(e) => update(id, { resolution: e.target.value })} className={field} title="Resolution">
            {c.resolutions.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </SettingRow>
      )}
      {c.ratios && (
        <SettingRow id={id} type="video" k="ratio">
          <select value={String(data.ratio ?? "")} onChange={(e) => update(id, { ratio: e.target.value })} className={field} title="Aspect ratio">
            {c.ratios.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </SettingRow>
      )}
      {c.supportsAudio && !split && (
        <SettingRow id={id} type="video" k="generateAudio">
          <label className="nodrag flex items-center gap-2 py-1 text-[10px] text-white/70">
            <input type="checkbox" checked={Boolean(data.generateAudio)} onChange={(e) => update(id, { generateAudio: e.target.checked })} />
            On
          </label>
        </SettingRow>
      )}
      {split && (
        <>
          <SettingRow id={id} type="video" k="voiceOver">
            <label className="nodrag flex items-center gap-2 py-1 text-[10px] text-white/70">
              <input type="checkbox" checked={voiceOver} onChange={(e) => update(id, { voiceOver: e.target.checked, music })} />
              On
            </label>
          </SettingRow>
          {voiceOver &&
            (has("voiceTrack") ? (
              <p className="text-[10px] text-teal-200">Uses the connected voice track.</p>
            ) : (
              <>
                <ModelSelect
                  value={String(data.voiceModelId ?? "")}
                  models={models.tts}
                  onChange={(mid) => update(id, { voiceModelId: mid, voice: models.tts.find((x) => x.id === mid)?.capabilities.voices?.[0]?.id ?? "" })}
                />
                <select value={String(data.voice ?? "")} onChange={(e) => update(id, { voice: e.target.value })} className={field} title="Voice">
                  <option value="">Pick a voice</option>
                  {(voiceModel?.capabilities.voices ?? []).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </>
            ))}
          <SettingRow id={id} type="video" k="music">
            <label className="nodrag flex items-center gap-2 py-1 text-[10px] text-white/70">
              <input type="checkbox" checked={music} onChange={(e) => update(id, { music: e.target.checked, voiceOver })} />
              On
            </label>
          </SettingRow>
          {music &&
            (has("musicTrack") ? (
              <p className="text-[10px] text-teal-200">Uses the connected music track.</p>
            ) : (
              <select value={String(data.musicEngine ?? "elevenlabs")} onChange={(e) => update(id, { musicEngine: e.target.value })} className={field} title="Who makes the music">
                <option value="elevenlabs">Music by ElevenLabs</option>
                <option value="suno" disabled={!models.suno}>
                  Music by Suno{models.suno ? "" : " (needs a sunoapi.org key)"}
                </option>
              </select>
            ))}
        </>
      )}
      {has("end") && <p className="text-[10px] text-white/40">Starts on the start frame and ends on the end frame.</p>}
      {c.startImageNote && <p className="text-[10px] text-white/40">{c.startImageNote}</p>}
    </Shell>
  );
}

export function TalkNode({ id, data }: P) {
  const { models, update, avatars } = useCanvas();
  const voiceModel = models.tts.find((x) => x.id === data.voiceModelId);
  const edges = useEdges();
  const hasTrack = edges.some((e) => e.target === id && e.targetHandle === "audio");
  const faceFrom = useNodes().find((n) => n.id === edges.find((e) => e.target === id && e.targetHandle === "face")?.source);
  const avatar = faceFrom?.type === "avatar" ? avatars.find((a) => a.id === faceFrom.data.avatarId) : undefined;
  return (
    <Shell id={id} type="talk">
      {hasTrack && <p className="rounded-md border border-teal-400/40 px-2 py-1 text-[10px] text-teal-200">Speaks the connected voice track; the script and voice below aren&apos;t used.</p>}
      {avatar && !hasTrack && <p className="rounded-md border border-teal-400/40 px-2 py-1 text-[10px] text-teal-200">Speaks with {avatar.name}&apos;s voice ({avatar.voiceLabel}); the voice below isn&apos;t used.</p>}
      <ModelSelect value={String(data.talkModelId ?? "")} models={models.lipsync} onChange={(mid) => update(id, { talkModelId: mid })} />
      <textarea value={String(data.script ?? "")} onChange={(e) => update(id, { script: e.target.value })} rows={3} placeholder="What they say (connected text is added)" className={area} />
      <ModelSelect
        value={String(data.voiceModelId ?? "")}
        models={models.tts}
        onChange={(mid) => update(id, { voiceModelId: mid, voice: models.tts.find((x) => x.id === mid)?.capabilities.voices?.[0]?.id ?? "" })}
      />
      <SettingRow id={id} type="talk" k="voice">
        <select value={String(data.voice ?? "")} onChange={(e) => update(id, { voice: e.target.value })} className={field}>
          {(voiceModel?.capabilities.voices ?? []).map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </SettingRow>
    </Shell>
  );
}

export function ReadNode({ id, data }: P) {
  const { update } = useCanvas();
  return (
    <Shell id={id} type="read">
      <textarea
        value={String(data.prompt ?? "")}
        onChange={(e) => update(id, { prompt: e.target.value })}
        rows={3}
        placeholder="What to write from the image, e.g. “Describe her outfit in one sentence” or “Write a video prompt for this scene” (connected text is added)"
        className={area}
      />
      <p className="text-[10px] text-white/40">Claude reads the image and writes this. Its text goes out to prompts and scripts. Included in your Claude plan.</p>
    </Shell>
  );
}

export function VoiceNode({ id, data }: P) {
  const { models, update } = useCanvas();
  const voiceModel = models.tts.find((x) => x.id === data.voiceModelId);
  const max = voiceModel?.capabilities.maxChars;
  const script = String(data.script ?? "");
  return (
    <Shell id={id} type="voice">
      <ModelSelect
        value={String(data.voiceModelId ?? "")}
        models={models.tts}
        onChange={(mid) => update(id, { voiceModelId: mid, voice: models.tts.find((x) => x.id === mid)?.capabilities.voices?.[0]?.id ?? "" })}
      />
      <SettingRow id={id} type="voice" k="voice">
        <select value={String(data.voice ?? "")} onChange={(e) => update(id, { voice: e.target.value })} className={field}>
          {(voiceModel?.capabilities.voices ?? []).map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </SettingRow>
      <textarea value={script} onChange={(e) => update(id, { script: e.target.value })} rows={3} placeholder="What the voice says (connected text is added)" className={area} />
      <div className="flex items-center gap-2 text-[10px] text-white/50">
        <span className="w-14 shrink-0">Speed</span>
        <input
          type="range"
          min={0.5}
          max={2}
          step={0.05}
          value={Number(data.speed ?? 1)}
          onChange={(e) => update(id, { speed: Number(e.target.value) })}
          className="nodrag min-w-0 flex-1"
        />
        <span className="w-8 text-right">{Number(data.speed ?? 1).toFixed(2)}×</span>
      </div>
      {max ? <p className="text-[10px] text-white/40">{script.length} / {max} characters (connected text counts too)</p> : null}
      <p className="text-[10px] text-white/40">Its audio track goes to the library.</p>
    </Shell>
  );
}

export function MusicNode({ id, data }: P) {
  const { models, update } = useCanvas();
  const custom = data.mode === "custom";
  const instrumental = Boolean(data.instrumental);
  const tab = (on: boolean) => `nodrag flex-1 rounded px-2 py-1 text-[10px] ${on ? "bg-white/15 text-white" : "text-white/50 hover:text-white"}`;
  return (
    <Shell id={id} type="music">
      {!models.suno && (
        <p className="rounded-md border border-amber-400/40 px-2 py-1 text-[10px] text-amber-200">
          Suno needs a sunoapi.org key.{" "}
          <Link href="/keys" className="nodrag underline">
            Add it on the Keys page
          </Link>
        </p>
      )}
      <div className="flex gap-1 rounded-md border border-white/15 p-0.5">
        <button onClick={() => update(id, { mode: "simple" })} className={tab(!custom)} title="Describe the song and Suno writes the words">
          Simple
        </button>
        <button onClick={() => update(id, { mode: "custom" })} className={tab(custom)} title="Your lyrics, a style of music and a title">
          Custom
        </button>
      </div>
      <textarea
        value={String(data.brief ?? "")}
        onChange={(e) => update(id, { brief: e.target.value })}
        rows={3}
        placeholder={custom ? "Style of music, e.g. “dreamy synth-pop, female vocals, 90 bpm” (connected text is added)" : "What the song is about (connected text is added)"}
        className={area}
      />
      {custom && !instrumental && (
        <textarea value={String(data.lyrics ?? "")} onChange={(e) => update(id, { lyrics: e.target.value })} rows={4} placeholder="Lyrics (connected lyrics are added)" className={area} />
      )}
      {custom && <input value={String(data.title ?? "")} onChange={(e) => update(id, { title: e.target.value })} maxLength={80} placeholder="Title (optional)" className={field} />}
      <SettingRow id={id} type="music" k="instrumental">
        <label className="nodrag flex items-center gap-2 py-1 text-[10px] text-white/70">
          <input type="checkbox" checked={instrumental} onChange={(e) => update(id, { instrumental: e.target.checked })} />
          No vocals
        </label>
      </SettingRow>
      {custom && !instrumental && (
        <div className="flex items-center gap-2 text-[10px] text-white/50">
          <span className="w-14 shrink-0">Voice</span>
          <select value={String(data.vocalGender ?? "")} onChange={(e) => update(id, { vocalGender: e.target.value || null })} className={field}>
            <option value="">Any</option>
            <option value="f">Female</option>
            <option value="m">Male</option>
          </select>
        </div>
      )}
      {custom && (
        <SettingRow id={id} type="music" k="lengthS">
          <select value={Number(data.lengthS ?? 120)} onChange={(e) => update(id, { lengthS: Number(e.target.value) })} className={field}>
            {MUSIC_LENGTHS.map((v) => (
              <option key={v} value={v}>
                {Math.floor(v / 60)}:{String(v % 60).padStart(2, "0")}
              </option>
            ))}
          </select>
        </SettingRow>
      )}
      <p className="text-[10px] text-white/40">Suno makes two takes; both go to the library.{custom ? "" : " Suno picks the length."}</p>
    </Shell>
  );
}

const minutes = (s: number | null) => (s == null ? "" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);

export function AudioAssetNode({ id, data }: P) {
  const { audios, update, addAudio } = useCanvas();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const chosen = audios.find((a) => a.id === data.assetId);

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/uploads?kind=audio", { method: "POST", body: form });
    const body = (await res.json().catch(() => ({}))) as { asset?: AssetView; error?: string };
    setUploading(false);
    if (!res.ok || !body.asset) return setError(body.error ?? "Upload failed");
    addAudio(body.asset);
    update(id, { assetId: body.asset.id });
  }

  return (
    <Shell id={id} type="audio-asset">
      <select value={String(data.assetId ?? "")} onChange={(e) => update(id, { assetId: e.target.value })} className={field}>
        <option value="">Pick a track from the library</option>
        {audios.map((a, i) => (
          <option key={a.id} value={a.id}>
            Track {audios.length - i}
            {a.durationS ? ` · ${minutes(a.durationS)}` : ""}
          </option>
        ))}
      </select>
      {chosen && <audio src={chosen.url} controls className="nodrag w-full" />}
      <input ref={fileRef} type="file" accept="audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <button onClick={() => fileRef.current?.click()} disabled={uploading} className="nodrag text-[10px] text-white/60 underline hover:text-white disabled:opacity-50">
        {uploading ? "Uploading…" : "Upload an MP3 or WAV"}
      </button>
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </Shell>
  );
}

export function VideoAssetNode({ id, data }: P) {
  const { videos, update } = useCanvas();
  const [picking, setPicking] = useState(!data.assetId);
  const chosen = videos.find((a) => a.id === data.assetId);
  return (
    <Shell id={id} type="video-asset">
      {chosen && !picking ? (
        <div className="space-y-1">
          <video src={`${chosen.url}#t=0.1`} controls muted playsInline className="nodrag max-h-48 w-full rounded bg-black" />
          <button onClick={() => setPicking(true)} className="nodrag text-[10px] text-white/60 underline hover:text-white">
            Change video
          </button>
        </div>
      ) : (
        <div className="nodrag nowheel grid max-h-48 grid-cols-3 gap-1 overflow-y-auto">
          {videos.map((a) => (
            <button key={a.id} onClick={() => (update(id, { assetId: a.id }), setPicking(false))} className="relative aspect-video overflow-hidden rounded bg-black hover:ring-2 hover:ring-white" title={minutes(a.durationS)}>
              <video src={`${a.url}#t=0.1`} muted playsInline preload="metadata" className="pointer-events-none h-full w-full object-cover" />
              {a.durationS ? <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 text-[9px]">{minutes(a.durationS)}</span> : null}
            </button>
          ))}
          {videos.length === 0 && <p className="col-span-3 text-[10px] text-white/40">No videos in the library yet.</p>}
        </div>
      )}
    </Shell>
  );
}

type Stroke = { r: number; points: { x: number; y: number }[] };

/** The image an Inpaint node changes: from an Image (library) node, or the result of the node that made it. */
function useConnectedImage(id: string): { assetId: string; url: string } | null {
  const { images, results } = useCanvas();
  const edge = useEdges().find((e) => e.target === id && e.targetHandle === "image");
  const src = useNodes().find((n) => n.id === edge?.source);
  if (!edge || !src) return null;
  if (src.type === "image-asset") {
    const a = images.find((x) => x.id === src.data.assetId);
    return a ? { assetId: a.id, url: a.url } : null;
  }
  const g = results[src.id];
  const a = g?.status === "succeeded" ? g.assets.filter((x) => x.type === "image")[outputIndex(edge.sourceHandle)] : undefined;
  return a ? { assetId: a.id, url: a.url } : null;
}

/** Paint the area to change over the image; saved as a black-and-white mask the size of the image. */
function MaskPainter({ image, onSaved }: { image: { assetId: string; url: string }; onSaved: (maskAssetId: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [brush, setBrush] = useState(0.06);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drawing = useRef<Stroke | null>(null);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !size) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, size.w, size.h);
    paintStrokes(ctx, drawing.current ? [...strokes, drawing.current] : strokes, "rgba(239,68,68,0.55)");
  });

  function at(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * (size?.w ?? 1), y: ((e.clientY - r.top) / r.height) * (size?.h ?? 1) };
  }
  function redraw() {
    const c = canvasRef.current;
    if (!c || !size) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, size.w, size.h);
    paintStrokes(ctx, drawing.current ? [...strokes, drawing.current] : strokes, "rgba(239,68,68,0.55)");
  }

  async function save() {
    if (!size || !strokes.length) return;
    setSaving(true);
    setError(null);
    try {
      const c = document.createElement("canvas");
      c.width = size.w;
      c.height = size.h;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, size.w, size.h);
      paintStrokes(ctx, strokes, "#fff");
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
      if (!blob) throw new Error("The painted area couldn't be saved");
      const body = new FormData();
      body.append("file", new File([blob], "mask.png", { type: "image/png" }));
      const res = await fetch("/api/uploads?kind=mask", { method: "POST", body });
      const data = (await res.json().catch(() => ({}))) as { asset?: { id: string }; error?: string };
      if (!res.ok || !data.asset) throw new Error(data.error ?? "The painted area couldn't be saved");
      onSaved(data.asset.id);
      setStrokes([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-1">
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image.url} alt="" onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} className="w-full rounded bg-black" />
        {size && (
          <canvas
            ref={canvasRef}
            width={size.w}
            height={size.h}
            className="nodrag nowheel absolute inset-0 h-full w-full cursor-crosshair touch-none"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drawing.current = { r: brush * size.w, points: [at(e)] };
              redraw();
            }}
            onPointerMove={(e) => {
              if (!drawing.current) return;
              drawing.current.points.push(at(e));
              redraw();
            }}
            onPointerUp={() => {
              const s = drawing.current;
              drawing.current = null;
              if (s) setStrokes((prev) => [...prev, s]);
            }}
          />
        )}
      </div>
      <div className="flex items-center gap-2 text-[10px] text-white/50">
        <span className="shrink-0">Brush</span>
        <input type="range" min={0.01} max={0.2} step={0.01} value={brush} onChange={(e) => setBrush(Number(e.target.value))} className="nodrag min-w-0 flex-1" />
        <button onClick={() => setStrokes((xs) => xs.slice(0, -1))} disabled={!strokes.length} className="nodrag underline hover:text-white disabled:opacity-40">
          Undo
        </button>
        <button onClick={() => setStrokes([])} disabled={!strokes.length} className="nodrag underline hover:text-white disabled:opacity-40">
          Clear
        </button>
      </div>
      <button
        onClick={() => void save()}
        disabled={!strokes.length || saving}
        className="nodrag w-full rounded-md border border-white/15 px-2 py-1 text-[10px] text-white/80 hover:bg-white/10 disabled:opacity-40"
      >
        {saving ? "Saving…" : "Save painted area"}
      </button>
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </div>
  );
}

function paintStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], color: string) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    ctx.lineWidth = s.r;
    if (s.points.length === 1) {
      ctx.beginPath();
      ctx.arc(s.points[0].x, s.points[0].y, s.r / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  }
}

export function InpaintNode({ id, data }: P) {
  const { models, update } = useCanvas();
  const image = useConnectedImage(id);
  const saved = Boolean(data.maskAssetId && image && data.maskFor === image.assetId);
  return (
    <Shell id={id} type="inpaint">
      {models.inpaint.length ? (
        <ModelSelect value={String(data.modelId ?? "")} models={models.inpaint} onChange={(mid) => update(id, { modelId: mid })} />
      ) : (
        <p className="rounded-md border border-amber-400/40 px-2 py-1 text-[10px] text-amber-200">
          Inpainting needs a fal or Replicate key.{" "}
          <Link href="/keys" className="nodrag underline">
            Add one on the Keys page
          </Link>
        </p>
      )}
      <textarea value={String(data.prompt ?? "")} onChange={(e) => update(id, { prompt: e.target.value })} rows={2} placeholder="What to put in the painted area (connected text is added)" className={area} />
      {image ? (
        <MaskPainter key={image.assetId} image={image} onSaved={(maskAssetId) => update(id, { maskAssetId, maskFor: image.assetId })} />
      ) : (
        <p className="text-[10px] text-white/40">Connect an image. If it comes from a model node, run that node first, then paint the area to change here.</p>
      )}
      <p className={`text-[10px] ${saved ? "text-emerald-400" : "text-white/40"}`}>
        {saved ? "A painted area is saved for this image. Paint and save again to replace it." : data.maskAssetId ? "The image changed: paint the area again." : "Paint over what should change, then save."}
      </p>
    </Shell>
  );
}

export function JoinNode({ id, data }: P) {
  const { update } = useCanvas();
  const pick = (k: string, values: string[]) => (
    <SettingRow id={id} type="join" k={k}>
      <select value={String(data[k] ?? "")} onChange={(e) => update(id, { [k]: e.target.value })} className={field}>
        {values.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </SettingRow>
  );
  return (
    <Shell id={id} type="join">
      {pick("ratio", ["16:9", "9:16", "1:1"])}
      {pick("resolution", ["720p", "1080p"])}
      <label className="nodrag flex items-center gap-2 text-[10px] text-white/70">
        <input type="checkbox" checked={data.clipSound !== false} onChange={(e) => update(id, { clipSound: e.target.checked })} />
        Keep the clips&apos; own sound
      </label>
      <div className="flex items-center gap-2 text-[10px] text-white/50">
        <span className="w-14 shrink-0">Soundtrack</span>
        <input
          type="range"
          min={0}
          max={2}
          step={0.05}
          value={Number(data.audioVolume ?? 1)}
          onChange={(e) => update(id, { audioVolume: Number(e.target.value) })}
          className="nodrag min-w-0 flex-1"
        />
        <span className="w-8 text-right">{Math.round(Number(data.audioVolume ?? 1) * 100)}%</span>
      </div>
      <p className="text-[10px] text-white/40">Clips play in order from top to bottom on the board, each up to a minute. The soundtrack starts with the first clip. Made on this server, free.</p>
    </Shell>
  );
}


/** An avatar and one of its images; a Talking clip with this face speaks with the avatar's voice. */
export function AvatarNode({ id, data }: P) {
  const { avatars, update } = useCanvas();
  const a = avatars.find((x) => x.id === data.avatarId);
  return (
    <Shell id={id} type="avatar">
      <select value={String(data.avatarId ?? "")} onChange={(e) => update(id, { avatarId: e.target.value, assetId: avatars.find((x) => x.id === e.target.value)?.images[0]?.id ?? "" })} className={field}>
        <option value="">Pick an avatar</option>
        {avatars.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
      {avatars.length === 0 && (
        <p className="text-[10px] text-white/40">
          No avatars yet.{" "}
          <Link href="/avatars" className="nodrag underline">
            Make one
          </Link>
        </p>
      )}
      {a && (
        <>
          <div className="nodrag nowheel grid max-h-48 grid-cols-4 gap-1 overflow-y-auto">
            {a.images.map((img) => (
              <button key={img.id} onClick={() => update(id, { assetId: img.id })} className={`aspect-square overflow-hidden rounded ${img.id === data.assetId ? "ring-2 ring-white" : "opacity-70 hover:opacity-100"}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.url} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
          <p className="text-[10px] text-white/40">Voice: {a.voiceLabel}. A Talking clip with this face speaks with it.</p>
        </>
      )}
    </Shell>
  );
}

/** Write text: Claude writes what the instruction asks, from the connected text or from scratch. */
export function WriteNode({ id, data }: P) {
  const { update } = useCanvas();
  return (
    <Shell id={id} type="write">
      <textarea
        value={String(data.prompt ?? "")}
        onChange={(e) => update(id, { prompt: e.target.value })}
        rows={3}
        placeholder="What to write, e.g. “Turn this into a 20-second script” or “Write a video prompt from this idea”"
        className={area}
      />
      <label className="nodrag flex items-center gap-2 text-[10px] text-white/70" title="Natural speech, nothing in brackets: for a Voice node or a talking clip">
        <input type="checkbox" checked={Boolean(data.spoken)} onChange={(e) => update(id, { spoken: e.target.checked })} />
        To be spoken aloud
      </label>
      <p className="text-[10px] text-white/40">Claude writes it from the connected text (or from scratch). Its text goes out to prompts and scripts. Included in your Claude plan.</p>
    </Shell>
  );
}

type StockHit = { id: number; kind: "photo" | "video"; thumb: string; durationS: number | null; alt: string; author: string };

/** Stock: search Pexels on the node; picking one copies it into the library. */
export function StockNode({ id, data }: P) {
  const { update } = useCanvas();
  const kind = data.kind === "video" ? "video" : "photo";
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<StockHit[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy("Searching…");
    setError(null);
    const res = await fetch(`/api/stock?${new URLSearchParams({ kind, q })}`);
    const body = (await res.json().catch(() => ({}))) as { items?: StockHit[]; error?: string };
    setBusy(null);
    if (!res.ok) return setError(body.error ?? "Search failed");
    setHits(body.items ?? []);
    if (!body.items?.length) setError("Nothing found. Try other words.");
  }

  async function pick(h: StockHit) {
    setBusy("Copying it into the library…");
    setError(null);
    const res = await fetch("/api/stock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: h.kind, id: h.id }) });
    const body = (await res.json().catch(() => ({}))) as { item?: { id: string; url: string; label: string }; error?: string };
    setBusy(null);
    if (!res.ok || !body.item) return setError(body.error ?? "Couldn't import it");
    update(id, { assetId: body.item.id, url: body.item.url, label: body.item.label, author: h.author });
    setHits([]);
  }

  const tab = (on: boolean) => `nodrag flex-1 rounded px-2 py-1 text-[10px] ${on ? "bg-white/15 text-white" : "text-white/50 hover:text-white"}`;
  return (
    <Shell id={id} type="stock" out={kind === "video" ? "video" : "image"}>
      <div className="flex gap-1 rounded-md border border-white/15 p-0.5">
        {(["photo", "video"] as const).map((k) => (
          <button key={k} onClick={() => k !== kind && (update(id, { kind: k, assetId: "", url: "", label: "" }), setHits([]))} className={tab(kind === k)}>
            {k === "photo" ? "Photos" : "Videos"}
          </button>
        ))}
      </div>
      {typeof data.url === "string" && data.url && data.assetId ? (
        <div className="space-y-1">
          {kind === "video" ? (
            <video src={`${data.url}#t=0.1`} controls muted playsInline className="nodrag max-h-48 w-full rounded bg-black" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.url} alt="" className="max-h-48 w-full rounded bg-black object-contain" />
          )}
          <p className="truncate text-[10px] text-white/40">
            {String(data.label ?? "")}
            {data.author ? ` · by ${String(data.author)} on Pexels` : ""}
          </p>
        </div>
      ) : null}
      <form onSubmit={search} className="flex gap-1">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${kind}s, or paste a Pexels link`} className={field} />
        <button type="submit" disabled={Boolean(busy)} className="nodrag rounded border border-white/15 px-2 text-[10px] text-white/80 hover:bg-white/10 disabled:opacity-40">
          Search
        </button>
      </form>
      {busy && <p className="animate-pulse text-[10px] text-white/50">{busy}</p>}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
      {hits.length > 0 && (
        <div className="nodrag nowheel grid max-h-48 grid-cols-3 gap-1 overflow-y-auto">
          {hits.map((h) => (
            <button key={h.id} onClick={() => void pick(h)} disabled={Boolean(busy)} title={`${h.alt} · ${h.author}`} className="relative aspect-video overflow-hidden rounded bg-black hover:ring-2 hover:ring-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={h.thumb} alt="" className="h-full w-full object-cover" />
              {h.durationS ? <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 text-[9px]">{minutes(h.durationS)}</span> : null}
            </button>
          ))}
        </div>
      )}
      <p className="text-[10px] text-white/40">Free Pexels stock. Picking one copies it into your library.</p>
    </Shell>
  );
}

/** Bridge: a clip that starts on one image and ends on the other. */
export function BridgeNode({ id, data }: P) {
  const { models, update } = useCanvas();
  const list = models.video.filter((x) => x.capabilities.supportsEndImage);
  const m = list.find((x) => x.id === data.modelId);
  const c = m?.capabilities ?? {};
  return (
    <Shell id={id} type="bridge">
      {list.length ? (
        <ModelSelect value={String(data.modelId ?? "")} models={list} onChange={(mid) => update(id, { modelId: mid, ...videoSettings(list.find((x) => x.id === mid), data), ratio: data.ratio })} />
      ) : (
        <p className="text-[10px] text-amber-200">No video model here can end on a given frame.</p>
      )}
      <textarea value={String(data.prompt ?? "")} onChange={(e) => update(id, { prompt: e.target.value })} rows={2} placeholder="What happens between them (connected text is added)" className={area} />
      <div className="grid grid-cols-3 gap-1">
        {m && (
          <select value={Number(data.duration)} onChange={(e) => update(id, { duration: Number(e.target.value) })} className={field} title="Duration">
            {durationOptions(m).map((d) => (
              <option key={d} value={d}>
                {d} s
              </option>
            ))}
          </select>
        )}
        {c.resolutions && (
          <select value={String(data.resolution ?? "")} onChange={(e) => update(id, { resolution: e.target.value })} className={field} title="Resolution">
            {c.resolutions.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        )}
        <select value={String(data.ratio ?? "16:9")} onChange={(e) => update(id, { ratio: e.target.value })} className={field} title="Shape both images are fitted to">
          {["16:9", "9:16", "1:1"].map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </div>
      {c.supportsAudio && (
        <label className="nodrag flex items-center gap-2 text-[10px] text-white/70">
          <input type="checkbox" checked={Boolean(data.generateAudio)} onChange={(e) => update(id, { generateAudio: e.target.checked })} />
          Sound
        </label>
      )}
      <p className="text-[10px] text-white/40">Both images are fitted to the same shape (free), then the clip starts on the first and ends on the second.</p>
    </Shell>
  );
}

/** Train character: a new character from the connected photos, with a trained likeness (LoRA). */
export function TrainNode({ id, data }: P) {
  const { models, update } = useCanvas();
  const trainer = models.train[0];
  const steps = trainer?.capabilities.trainingSteps ?? [];
  const n = useEdges().filter((e) => e.target === id && e.targetHandle === "photos").length;
  const price = trainer ? Math.round(Number(data.steps ?? 0) * trainer.pricing.usd * 1_000_000) : null;
  return (
    <Shell id={id} type="train">
      <p className="rounded-md border border-amber-400/40 px-2 py-1 text-[10px] text-amber-200">
        Training takes several minutes and costs money{price != null ? ` (about ${formatUsd(price)} for ${Number(data.steps)} steps)` : ""}. Nodes that use the character wait until it&apos;s trained; run them again then.
      </p>
      <input value={String(data.name ?? "")} onChange={(e) => update(id, { name: e.target.value })} maxLength={60} placeholder="Character name" className={field} />
      {trainer ? (
        <select value={Number(data.steps ?? 1000)} onChange={(e) => update(id, { steps: Number(e.target.value) })} className={field} title="Training steps">
          {steps.map((s) => (
            <option key={s} value={s}>
              {s} steps{trainer.pricing.unit === "step" ? ` · ${formatUsd(Math.round(s * trainer.pricing.usd * 1_000_000))}` : ""}
            </option>
          ))}
        </select>
      ) : (
        <p className="text-[10px] text-amber-200">
          No trainer is set up.{" "}
          <Link href="/keys" className="nodrag underline">
            Add a fal key
          </Link>
        </p>
      )}
      <label className="nodrag flex items-start gap-2 text-[10px] text-white/70">
        <input type="checkbox" checked={Boolean(data.consent)} onChange={(e) => update(id, { consent: e.target.checked })} className="mt-0.5" />I have permission from the person in these photos to make a likeness of them.
      </label>
      <p className={`text-[10px] ${n >= 10 ? "text-white/40" : "text-amber-200"}`}>{n} of at least 10 photos connected (up to 20), clear and varied, one person.</p>
    </Shell>
  );
}

export const NODE_TYPES = {
  text: TextNode,
  "image-asset": ImageAssetNode,
  character: CharacterNode,
  lora: LoraNode,
  field: FieldNode,
  image: ImageNode,
  video: VideoNode,
  talk: TalkNode,
  read: ReadNode,
  voice: VoiceNode,
  music: MusicNode,
  "audio-asset": AudioAssetNode,
  "video-asset": VideoAssetNode,
  inpaint: InpaintNode,
  join: JoinNode,
  avatar: AvatarNode,
  write: WriteNode,
  stock: StockNode,
  bridge: BridgeNode,
  train: TrainNode,
};

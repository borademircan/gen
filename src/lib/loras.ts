// LoRAs from elsewhere, for the canvas's LoRA node: search Civitai and Hugging Face for FLUX.1 dev
// LoRAs, or look up a pasted link. Every result is shown, adult ones included (the owner's choice);
// `nsfw` only labels them. Nothing here downloads weights: the worker does that (src/worker).

import { InputError } from "@/lib/generations";
import { secret } from "@/lib/secrets";

export type LoraSource = "civitai" | "huggingface";

export type LoraHit = {
  source: LoraSource | "link";
  id: string;
  name: string;
  author: string | null;
  /** The .safetensors file to load. */
  url: string;
  /** The model's page, to read about it. */
  pageUrl: string | null;
  preview: string | null;
  /** Words the LoRA was trained on; they go into the prompt. */
  triggerWords: string;
  baseModel: string | null;
  sizeMB: number | null;
  downloads: number | null;
  nsfw: boolean;
};

export type LoraPage = { items: LoraHit[]; next: string | null };

const TIMEOUT = 15_000;
const CIVITAI = "https://civitai.com/api/v1";
const HF = "https://huggingface.co";
const HF_FLUX = "base_model:adapter:black-forest-labs/FLUX.1-dev";

async function getJson(url: string, headers: Record<string, string> = {}): Promise<{ body: unknown; res: Response }> {
  const res = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(TIMEOUT) });
  if (res.status === 404) throw new InputError("Not found there. Check the link.");
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  return { body: await res.json(), res };
}

function civitaiHeaders(): Record<string, string> {
  const token = secret("CIVITAI_API_TOKEN");
  return token ? { authorization: `Bearer ${token}` } : {};
}

// ---------- Civitai ----------

type CivitaiFile = { name?: string; type?: string; primary?: boolean; sizeKB?: number; downloadUrl?: string };
type CivitaiVersion = {
  id: number;
  modelId?: number;
  baseModel?: string;
  trainedWords?: string[];
  files?: CivitaiFile[];
  images?: { url?: string; type?: string }[];
  model?: { name?: string; nsfw?: boolean };
};
type CivitaiModel = {
  id: number;
  name: string;
  nsfw?: boolean;
  creator?: { username?: string };
  stats?: { downloadCount?: number };
  modelVersions?: CivitaiVersion[];
};

/** A smaller copy of a Civitai image (their CDN resizes on the fly). */
function civitaiThumb(url: string | undefined): string | null {
  if (!url) return null;
  // …/<uuid>/original=true/<n>.jpeg or …/<uuid>/width=450/<n>.jpeg → …/<uuid>/width=320/<n>.jpeg
  return /\/(original=true|width=\d+)\//.test(url) ? url.replace(/\/(original=true|width=\d+)\//, "/width=320/") : url.replace(/\/([^/]+)$/, "/width=320/$1");
}

function civitaiHit(m: { id: number; name: string; nsfw?: boolean; author?: string; downloads?: number }, v: CivitaiVersion): LoraHit | null {
  const file = v.files?.find((f) => f.primary && f.type === "Model") ?? v.files?.find((f) => f.type === "Model" && f.name?.endsWith(".safetensors"));
  if (!file?.downloadUrl) return null;
  return {
    source: "civitai",
    id: `civitai:${v.id}`,
    name: m.name,
    author: m.author ?? null,
    url: file.downloadUrl,
    pageUrl: `https://civitai.com/models/${m.id}?modelVersionId=${v.id}`,
    preview: civitaiThumb(v.images?.find((i) => i.type !== "video")?.url),
    triggerWords: (v.trainedWords ?? []).map((w) => w.trim()).filter(Boolean).join(", "),
    baseModel: v.baseModel ?? null,
    sizeMB: file.sizeKB ? Math.round(file.sizeKB / 1024) : null,
    downloads: m.downloads ?? null,
    nsfw: Boolean(m.nsfw),
  };
}

async function searchCivitai(q: string, cursor: string | null, limit: number): Promise<LoraPage> {
  const p = new URLSearchParams({ types: "LORA", baseModels: "Flux.1 D", limit: String(limit), nsfw: "true", sort: "Most Downloaded" });
  if (q) p.set("query", q);
  if (cursor) p.set("cursor", cursor);
  const { body } = await getJson(`${CIVITAI}/models?${p}`, civitaiHeaders());
  const b = body as { items?: CivitaiModel[]; metadata?: { nextCursor?: string | number } };
  const items = (b.items ?? []).flatMap((m) => {
    const v = m.modelVersions?.find((x) => x.baseModel?.startsWith("Flux.1")) ?? m.modelVersions?.[0];
    const hit = v && civitaiHit({ id: m.id, name: m.name, nsfw: m.nsfw, author: m.creator?.username, downloads: m.stats?.downloadCount }, v);
    return hit ? [hit] : [];
  });
  return { items, next: b.metadata?.nextCursor != null ? String(b.metadata.nextCursor) : null };
}

// ---------- Hugging Face ----------

type HfModel = {
  id: string;
  downloads?: number;
  private?: boolean;
  gated?: boolean | string;
  tags?: string[];
  siblings?: { rfilename: string }[];
  cardData?: { instance_prompt?: string | string[] | null; base_model?: string | string[]; widget?: { output?: { url?: string } }[] };
};

/** The weights file: the one at the top level if there is one, skipping training checkpoints. */
function hfWeights(m: HfModel, wanted?: string): string | null {
  const files = (m.siblings ?? []).map((s) => s.rfilename).filter((f) => f.endsWith(".safetensors"));
  if (wanted) return files.includes(wanted) ? wanted : null;
  const usable = files.filter((f) => !/checkpoint|optimizer|ema/i.test(f));
  // Repos that hold LoRAs for several model families: take a FLUX one.
  const flux = usable.filter((f) => /flux/i.test(f));
  const pool = flux.length ? flux : usable;
  return pool.sort((a, b) => a.split("/").length - b.split("/").length || a.length - b.length)[0] ?? null;
}

function hfHit(m: HfModel, wanted?: string): LoraHit | null {
  if (m.private || (m.gated && m.gated !== "false")) return null; // can't be downloaded without the owner's approval
  const file = hfWeights(m, wanted);
  if (!file) return null;
  const prompt = m.cardData?.instance_prompt;
  const preview = m.cardData?.widget?.find((w) => w.output?.url)?.output?.url;
  const base = m.cardData?.base_model;
  return {
    source: "huggingface",
    id: `hf:${m.id}/${file}`,
    name: m.id.split("/")[1] ?? m.id,
    author: m.id.split("/")[0] ?? null,
    url: `${HF}/${m.id}/resolve/main/${file.split("/").map(encodeURIComponent).join("/")}`,
    pageUrl: `${HF}/${m.id}`,
    preview: preview ? (/^https?:\/\//.test(preview) ? preview : `${HF}/${m.id}/resolve/main/${preview}`) : null,
    triggerWords: (Array.isArray(prompt) ? prompt.join(", ") : (prompt ?? "")).trim(),
    baseModel: (Array.isArray(base) ? base[0] : base) ?? null,
    sizeMB: null,
    downloads: m.downloads ?? null,
    nsfw: Boolean(m.tags?.includes("not-for-all-audiences")),
  };
}

async function searchHuggingFace(q: string, cursor: string | null, limit: number): Promise<LoraPage> {
  const p = new URLSearchParams({ filter: HF_FLUX, sort: "downloads", limit: String(limit), full: "true", cardData: "true" });
  if (q) p.set("search", q);
  if (cursor) p.set("cursor", cursor);
  const { body, res } = await getJson(`${HF}/api/models?${p}`);
  // Paging: the Link header's rel="next" URL carries an opaque cursor.
  const nextUrl = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1];
  const next = nextUrl ? new URL(nextUrl).searchParams.get("cursor") : null;
  return { items: (body as HfModel[]).flatMap((m) => hfHit(m) ?? []), next };
}

// ---------- Public ----------

export async function searchLoras(source: LoraSource, q: string, cursor: string | null, limit = 24): Promise<LoraPage> {
  const query = q.trim().slice(0, 100);
  return source === "civitai" ? searchCivitai(query, cursor, limit) : searchHuggingFace(query, cursor, limit);
}

/** FLUX.1 LoRAs only: one made for another model family loads but does nothing useful (or fails). */
function checkFlux(hit: LoraHit): LoraHit {
  if (hit.baseModel && !/flux/i.test(hit.baseModel)) {
    throw new InputError(`That LoRA was made for ${hit.baseModel}. The image models here are FLUX, so pick a FLUX.1 LoRA.`);
  }
  return hit;
}

/** A pasted link: a Civitai or Hugging Face model page, or a direct link to a .safetensors file. */
export async function lookupLoraLink(raw: string): Promise<LoraHit> {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new InputError("That isn't a link");
  }
  if (u.protocol !== "https:") throw new InputError("Use an https:// link");
  const host = u.hostname.replace(/^www\./, "");
  const parts = u.pathname.split("/").filter(Boolean);

  if (host === "civitai.com") {
    // /models/<id>[/<slug>]?modelVersionId=<v>  or  /api/download/models/<v>
    let version: CivitaiVersion;
    let model: { id: number; name: string; nsfw?: boolean; author?: string; downloads?: number };
    if (parts[0] === "models" && /^\d+$/.test(parts[1] ?? "")) {
      const { body } = await getJson(`${CIVITAI}/models/${parts[1]}`, civitaiHeaders());
      const m = body as CivitaiModel;
      const wanted = Number(u.searchParams.get("modelVersionId"));
      const v = m.modelVersions?.find((x) => x.id === wanted) ?? m.modelVersions?.[0];
      if (!v) throw new InputError("That Civitai model has no files");
      version = v;
      model = { id: m.id, name: m.name, nsfw: m.nsfw, author: m.creator?.username, downloads: m.stats?.downloadCount };
    } else if (parts[0] === "api" && parts[1] === "download" && parts[2] === "models" && /^\d+$/.test(parts[3] ?? "")) {
      const { body } = await getJson(`${CIVITAI}/model-versions/${parts[3]}`, civitaiHeaders());
      version = body as CivitaiVersion;
      model = { id: version.modelId ?? 0, name: version.model?.name ?? `Civitai ${version.id}`, nsfw: version.model?.nsfw };
    } else {
      throw new InputError("Paste the link of a Civitai model page (civitai.com/models/…)");
    }
    const hit = civitaiHit(model, version);
    if (!hit) throw new InputError("That Civitai model has no .safetensors file");
    return checkFlux(hit);
  }

  if (host === "huggingface.co") {
    // /<owner>/<repo>[/(blob|resolve)/<rev>/<file…>]
    if (parts.length < 2) throw new InputError("Paste the link of a Hugging Face model page (huggingface.co/owner/name)");
    const id = `${parts[0]}/${parts[1]}`;
    const file = (parts[2] === "blob" || parts[2] === "resolve") && parts.length > 4 ? parts.slice(4).map(decodeURIComponent).join("/") : undefined;
    const { body } = await getJson(`${HF}/api/models/${id}`);
    const hit = hfHit(body as HfModel, file);
    if (!hit) throw new InputError(file ? `${file} isn't in ${id}` : `${id} has no .safetensors file you can download (it may be gated)`);
    return checkFlux(hit);
  }

  if (u.pathname.endsWith(".safetensors")) {
    const name = decodeURIComponent(parts.at(-1) ?? "lora").replace(/\.safetensors$/, "");
    return { source: "link", id: `link:${u.href}`, name, author: host, url: u.href, pageUrl: null, preview: null, triggerWords: "", baseModel: null, sizeMB: null, downloads: null, nsfw: false };
  }
  throw new InputError("Paste a Civitai or Hugging Face model link, or a link to a .safetensors file");
}

// ---------- Mixed files ----------

/** Key layouts LoRA files come in; a loader expects one per file. */
function layoutOf(key: string): string {
  if (key.startsWith("transformer.") || key.startsWith("text_encoder.")) return "diffusers";
  if (key.startsWith("lora_unet_") || key.startsWith("lora_te")) return "kohya";
  if (key.startsWith("diffusion_model.")) return "comfy";
  if (key.startsWith("base_model.model.")) return "peft";
  return "other";
}

/**
 * Some Civitai files pack several LoRAs, each saved in a different key layout, into one
 * .safetensors. Replicate refuses those ("Incompatible keys detected"). This keeps only the
 * layout holding the most weights (a whole LoRA in itself) and drops the rest. Files in one
 * layout come back unchanged.
 */
export function singleLayoutLora(file: Buffer): { data: Buffer; kept: string | null; dropped: string[] } {
  const unchanged = { data: file, kept: null, dropped: [] };
  if (file.length < 8) return unchanged;
  const n = Number(file.readBigUInt64LE(0));
  if (n <= 0 || 8 + n > file.length) return unchanged;
  let header: Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] }>;
  try {
    header = JSON.parse(file.subarray(8, 8 + n).toString("utf8"));
  } catch {
    return unchanged;
  }
  const { __metadata__: meta, ...tensors } = header as Record<string, unknown> as typeof header & { __metadata__?: unknown };
  const bytes = new Map<string, number>();
  for (const [k, t] of Object.entries(tensors)) bytes.set(layoutOf(k), (bytes.get(layoutOf(k)) ?? 0) + t.data_offsets[1] - t.data_offsets[0]);
  const layouts = [...bytes.keys()].filter((l) => l !== "other");
  if (layouts.length < 2) return unchanged;
  const kept = layouts.sort((a, b) => bytes.get(b)! - bytes.get(a)!)[0];

  const base = 8 + n;
  const out: Record<string, unknown> = meta ? { __metadata__: meta } : {};
  const parts: Buffer[] = [];
  let offset = 0;
  for (const [k, t] of Object.entries(tensors)) {
    if (layoutOf(k) !== kept) continue;
    const [s, e] = t.data_offsets;
    parts.push(file.subarray(base + s, base + e));
    out[k] = { dtype: t.dtype, shape: t.shape, data_offsets: [offset, offset + e - s] };
    offset += e - s;
  }
  // The header is padded with spaces to a multiple of 8 bytes, as safetensors writers do.
  let json = JSON.stringify(out);
  json += " ".repeat((8 - (Buffer.byteLength(json) % 8)) % 8);
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(Buffer.byteLength(json)));
  return { data: Buffer.concat([len, Buffer.from(json, "utf8"), ...parts]), kept, dropped: layouts.filter((l) => l !== kept) };
}

/** Civitai's download links need an account token and answer with a redirect, so the worker re-hosts them on fal. */
export function needsRehost(url: string): boolean {
  try {
    return new URL(url).hostname.replace(/^www\./, "") === "civitai.com";
  } catch {
    return false;
  }
}

/** Link checks for a LoRA added to an image job: https only, and one of the sources above. */
export function checkLoraUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "isn't a link";
  }
  if (u.protocol !== "https:") return "must be an https:// link";
  const host = u.hostname.replace(/^www\./, "");
  if (host === "civitai.com" || host === "huggingface.co" || u.pathname.endsWith(".safetensors") || /(^|\.)fal\.media$/.test(host)) return null;
  return "must be a Civitai, Hugging Face or .safetensors link";
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { foldersForGeneration, listFolders } from "@/lib/folders";
import { getGenerationView, getImageAsset, START_IMAGE_TYPES, TERMINAL_STATUSES } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { AssetPreview, PendingState, StatusText } from "../../generation-card";
import { RefreshWhenDone } from "../../refresh-when-done";
import { addToFolderAction, removeFromFolderAction } from "../actions";
import { RerunButton } from "./detail-actions";

const LABELS: Record<string, string> = {
  imageSize: "Size",
  aspectRatio: "Aspect ratio",
  numImages: "Images",
  resolution: "Resolution",
  ratio: "Aspect ratio",
  duration: "Duration (s)",
  generateAudio: "Sound",
};

function show(v: unknown) {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "On" : "Off";
  return String(v);
}

export default async function GenerationPage({ params }: PageProps<"/library/[id]">) {
  const { id } = await params;
  const g = await getGenerationView(id);
  if (!g) notFound();

  const startAssetId = typeof g.inputs.startAssetId === "string" ? g.inputs.startAssetId : null;
  const [inFolders, allFolders, startAsset] = await Promise.all([
    foldersForGeneration(g.id),
    listFolders(),
    startAssetId ? getImageAsset(startAssetId) : Promise.resolve(null),
  ]);
  const otherFolders = allFolders.filter((f) => !inFolders.some((x) => x.id === f.id));
  const HIDDEN = ["prompt", "startAssetId", "characterId", "characterName", "characterNote", "keyframeGenerationId", "outputText"];
  const settings = Object.entries(g.inputs).filter(([k]) => !HIDDEN.includes(k));
  const characterId = typeof g.inputs.characterId === "string" ? g.inputs.characterId : null;
  const keyframeId = typeof g.inputs.keyframeGenerationId === "string" ? g.inputs.keyframeGenerationId : null;

  return (
    <div className="space-y-6">
      <Link href="/library" className="text-sm text-white/60 hover:text-white">
        ← Library
      </Link>
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section className="space-y-3">
          {!TERMINAL_STATUSES.includes(g.status as (typeof TERMINAL_STATUSES)[number]) && <RefreshWhenDone ids={[g.id]} />}
          {g.assets.length === 0 ? (
            <div className={`flex items-center justify-center rounded-xl border border-white/10 text-sm text-white/50 ${g.kind === "video" ? "aspect-video" : "aspect-square"}`}>
              {g.status === "failed" ? "Failed, nothing was made" : <PendingState status={g.status} kind={g.kind} />}
            </div>
          ) : (
            g.assets.map((a) => (
              <div key={a.id} className="space-y-2 overflow-hidden rounded-xl border border-white/10">
                <AssetPreview asset={a} alt={g.prompt} controls text={g.inputs.outputText} />
                <div className="flex flex-wrap gap-2 p-2 text-sm">
                  <a href={a.url.startsWith("/media/") ? `${a.url}?download=1` : a.url} download className="rounded-md border border-white/15 px-2 py-1 hover:bg-white/10">
                    Download
                  </a>
                  {a.type === "image" && START_IMAGE_TYPES.includes(a.contentType) && (
                    <Link href={`/video?start=${a.id}`} className="rounded-md border border-white/15 px-2 py-1 hover:bg-white/10">
                      Use as start frame
                    </Link>
                  )}
                </div>
              </div>
            ))
          )}
        </section>

        <aside className="space-y-5 text-sm">
          <div className="space-y-1">
            <p className="text-base text-white/90">{g.prompt}</p>
            <StatusText g={g} />
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-white/50">Model</dt>
            <dd>{g.modelName}</dd>
            <dt className="text-white/50">Type</dt>
            <dd>{g.kind}</dd>
            {characterId && (
              <>
                <dt className="text-white/50">Character</dt>
                <dd>
                  <Link href={`/characters/${characterId}`} className="underline">
                    {String(g.inputs.characterName ?? "character")}
                  </Link>
                </dd>
              </>
            )}
            {keyframeId && (
              <>
                <dt className="text-white/50">Keyframe</dt>
                <dd>
                  <Link href={`/library/${keyframeId}`} className="underline">
                    keyframe image
                  </Link>
                </dd>
              </>
            )}
            {settings.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-white/50">{LABELS[k] ?? k}</dt>
                <dd>{k === "ratio" && v === null && startAsset ? "From start image" : show(v)}</dd>
              </div>
            ))}
            <dt className="text-white/50">Estimated</dt>
            <dd>{formatUsd(g.estCostMicros)}</dd>
            <dt className="text-white/50">Actual</dt>
            <dd>{g.costMicros != null ? formatUsd(g.costMicros) : g.status === "failed" ? "Not charged" : "—"}</dd>
            <dt className="text-white/50">Started</dt>
            <dd>{new Date(g.createdAt).toLocaleString()}</dd>
            {g.completedAt && (
              <>
                <dt className="text-white/50">Finished</dt>
                <dd>{new Date(g.completedAt).toLocaleString()}</dd>
              </>
            )}
            {g.parentId && (
              <>
                <dt className="text-white/50">Re-run of</dt>
                <dd>
                  <Link href={`/library/${g.parentId}`} className="underline">
                    earlier generation
                  </Link>
                </dd>
              </>
            )}
          </dl>

          {startAsset && (
            <div className="space-y-1">
              <p className="text-white/50">Start frame</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={startAsset.url} alt="Start frame" className="h-24 rounded object-cover" />
            </div>
          )}

          <RerunButton id={g.id} estimate={formatUsd(g.estCostMicros)} />

          <div className="space-y-2">
            <p className="text-white/50">Folders</p>
            {inFolders.length === 0 && <p className="text-white/40">Not in any folder.</p>}
            <ul className="space-y-1">
              {inFolders.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-2">
                  <Link href={`/library?folder=${f.id}`} className="truncate hover:underline">
                    {f.name}
                  </Link>
                  <form action={removeFromFolderAction}>
                    <input type="hidden" name="folderId" value={f.id} />
                    <input type="hidden" name="generationId" value={g.id} />
                    <button className="text-xs text-white/50 hover:text-white">Remove</button>
                  </form>
                </li>
              ))}
            </ul>
            {otherFolders.length > 0 ? (
              <form action={addToFolderAction} className="flex gap-2">
                <input type="hidden" name="generationId" value={g.id} />
                <select name="folderId" aria-label="Folder" className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/30 px-2 py-1.5">
                  {otherFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <button className="rounded-md border border-white/15 px-2 hover:bg-white/10">Add</button>
              </form>
            ) : (
              allFolders.length === 0 && <p className="text-xs text-white/40">Create folders on the Library page.</p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

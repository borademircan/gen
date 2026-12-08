import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { foldersForGeneration, listFolders } from "@/lib/folders";
import { getGenerationView, getImageAsset, isEditableAnimation, START_IMAGE_TYPES, TERMINAL_STATUSES } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { ConfirmDeleteButton } from "../../confirm-delete-button";
import { CancelJobButton } from "../../cancel-job-button";
import { PendingState, StatusText } from "../../generation-card";
import { RefreshWhenDone } from "../../refresh-when-done";
import { addToFolderAction, removeFromFolderAction } from "../actions";
import { PrivateButton, RerunButton } from "./detail-actions";
import { AssetStage, DetailModal } from "./viewer";

const LABELS: Record<string, string> = {
  imageSize: "Size",
  aspectRatio: "Aspect ratio",
  numImages: "Images",
  resolution: "Resolution",
  ratio: "Aspect ratio",
  duration: "Duration (s)",
  generateAudio: "Sound",
};

/** A setting's value on one line: long ones end in "…" (full text on hover), web addresses open in a new tab. */
function Value({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <>—</>;
  if (typeof v === "boolean") return <>{v ? "On" : "Off"}</>;
  const text = typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^https?:\/\//.test(text)) {
    return (
      <a href={text} target="_blank" rel="noreferrer" title={text} className="block truncate underline decoration-white/30 hover:decoration-white">
        {text}
      </a>
    );
  }
  return (
    <span title={text} className="block truncate">
      {text}
    </span>
  );
}

export default async function GenerationPage({ params }: PageProps<"/library/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const g = await getGenerationView(id);
  // Someone else's private item doesn't exist for you.
  if (!g || (g.privateTo && g.privateTo !== user.id)) notFound();

  const startAssetId = typeof g.inputs.startAssetId === "string" ? g.inputs.startAssetId : null;
  const [inFolders, allFolders, startAsset] = await Promise.all([
    foldersForGeneration(g.id),
    listFolders(),
    startAssetId ? getImageAsset(startAssetId) : Promise.resolve(null),
  ]);
  const otherFolders = allFolders.filter((f) => !inFolders.some((x) => x.id === f.id));
  const HIDDEN = ["prompt", "startAssetId", "characterId", "characterName", "characterNote", "keyframeGenerationId", "outputText", "scenes", "sourceFiles", "editOf", "editScene", "maskAssetId", "revisionOf"];
  const settings = Object.entries(g.inputs).filter(([k]) => !HIDDEN.includes(k));
  const characterId = typeof g.inputs.characterId === "string" ? g.inputs.characterId : null;
  const keyframeId = typeof g.inputs.keyframeGenerationId === "string" ? g.inputs.keyframeGenerationId : null;

  const stage = (
    <>
      {!TERMINAL_STATUSES.includes(g.status as (typeof TERMINAL_STATUSES)[number]) && <RefreshWhenDone ids={[g.id]} />}
      <AssetStage
        assets={g.assets.map((a) => ({ ...a, canStart: a.type === "image" && START_IMAGE_TYPES.includes(a.contentType) }))}
        alt={g.prompt}
        text={g.inputs.outputText}
        empty={g.status === "failed" ? "Failed, nothing was made" : <PendingState status={g.status} kind={g.kind} />}
      />
    </>
  );

  return (
    <DetailModal stage={stage}>
      <div className="space-y-1">
        <p className="text-base text-white/90">{g.prompt}</p>
        <StatusText g={g} />
        {(g.status === "queued" || g.status === "running") && <CancelJobButton id={g.id} refresh />}
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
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
            <dd className="min-w-0">{k === "ratio" && v === null && startAsset ? "From start image" : <Value v={v} />}</dd>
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
        {!g.parentId && typeof g.inputs.revisionOf === "string" && (
          <>
            <dt className="text-white/50">Edit of</dt>
            <dd>
              <Link href={`/edit/${g.inputs.revisionOf}`} className="underline">
                an uploaded image
              </Link>
            </dd>
          </>
        )}
        {g.parentId && (
          <>
            <dt className="text-white/50">{typeof g.inputs.editOf === "string" || typeof g.inputs.revisionOf === "string" ? "Edit of" : "Re-run of"}</dt>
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

      <div className="flex flex-wrap items-start gap-2">
        <RerunButton id={g.id} estimate={formatUsd(g.estCostMicros)} />
        <PrivateButton id={g.id} isPrivate={Boolean(g.privateTo)} />
        {g.kind === "image" && g.status === "succeeded" && g.assets.some((a) => a.type === "image") && (
          <Link href={`/library/${g.id}/edit`} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10">
            Edit image
          </Link>
        )}
        {isEditableAnimation(g) && (
          <Link href={`/library/${g.id}/edit`} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10">
            Edit scenes
          </Link>
        )}
        {TERMINAL_STATUSES.includes(g.status as (typeof TERMINAL_STATUSES)[number]) && (
          <ConfirmDeleteButton url={`/api/generations/${g.id}`} name="this result" question="Delete it and its files for good?" leaveTo="/library" />
        )}
      </div>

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
    </DetailModal>
  );
}

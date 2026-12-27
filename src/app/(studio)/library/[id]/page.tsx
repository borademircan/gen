import Link from "next/link";
import { notFound } from "next/navigation";
import { ClampedPrompt } from "./clamped-prompt";
import { requireUser } from "@/lib/auth";
import { folderHref, foldersForGeneration, listFolders } from "@/lib/folders";
import { getGenerationView, getImageAsset, isEditableAnimation, START_IMAGE_TYPES, TERMINAL_STATUSES } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";
import { Card, IconButton, IconLink, Select } from "@/components/ui";
import { ConfirmDeleteButton } from "../../confirm-delete-button";
import { CancelJobButton } from "../../cancel-job-button";
import { PendingState, StatusText } from "../../generation-card";
import { RefreshWhenDone } from "../../refresh-when-done";
import { addToFolderAction, removeFromFolderAction } from "../actions";
import { RerunButton } from "./detail-actions";
import { CompareButton } from "../../compare/compare-button";
import { compareEntries } from "../../compare/compare-entries";
import { AssetStage, DetailModal } from "./viewer";
import { PrivateToggle } from "../../private-toggle";

const LABELS: Record<string, string> = {
  imageSize: "Size",
  aspectRatio: "Aspect ratio",
  numImages: "Images",
  resolution: "Resolution",
  ratio: "Aspect ratio",
  duration: "Duration (s)",
  generateAudio: "Sound",
};

const DT = "text-ink-muted";
const LINK = "text-accent-strong underline decoration-accent/40 underline-offset-2 hover:decoration-accent-strong";
const HEADING = "text-micro font-medium tracking-wider text-ink-faint uppercase";

/** A setting's value on one line: long ones end in "…" (full text on hover), web addresses open in a new tab. */
function Value({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <>—</>;
  if (typeof v === "boolean") return <>{v ? "On" : "Off"}</>;
  const text = typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^https?:\/\//.test(text)) {
    return (
      <a href={text} target="_blank" rel="noreferrer" title={text} className="block truncate text-accent-strong underline decoration-accent/40 underline-offset-2 hover:decoration-accent-strong">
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
    startAssetId ? getImageAsset(user, startAssetId) : Promise.resolve(null),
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
        downloadAllUrl={g.assets.length > 1 ? `/api/generations/${g.id}/download` : undefined}
        text={g.inputs.outputText}
        panorama={g.inputs.imageSize === "panorama_2_1"}
        empty={g.status === "failed" ? "Failed, nothing was made" : <PendingState g={g} />}
      />
    </>
  );

  return (
    <DetailModal stage={stage}>
      <div className="space-y-3">
        <ClampedPrompt text={g.prompt} />
        <div className="flex flex-wrap items-center gap-2 text-caption">
          <StatusText g={g} />
          {(g.status === "queued" || g.status === "running") && <CancelJobButton id={g.id} refresh />}
        </div>
      </div>

      <div className="flex flex-wrap items-start gap-2">
        <RerunButton id={g.id} estimate={formatUsd(g.estCostMicros)} />
        <PrivateToggle kind="generation" id={g.id} isPrivate={Boolean(g.privateTo)} tip="top" />
        {g.status === "succeeded" && <CompareButton entries={compareEntries(g.assets, g.prompt || g.modelName, g.id)} size="md" tip="top" />}
        {g.kind === "image" && g.status === "succeeded" && g.assets.some((a) => a.type === "image") && (
          <IconLink href={`/library/${g.id}/edit`} icon="edit" label="Edit image" />
        )}
        {isEditableAnimation(g) && <IconLink href={`/library/${g.id}/edit`} icon="edit" label="Edit scenes" />}
        {TERMINAL_STATUSES.includes(g.status as (typeof TERMINAL_STATUSES)[number]) && (
          <ConfirmDeleteButton url={`/api/generations/${g.id}`} name="this result" question="Delete it and its files for good?" leaveTo="/" />
        )}
      </div>

      <Card surface="sunken" className="p-4">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-body">
          <dt className={DT}>Model</dt>
          <dd className="text-ink">{g.modelName}</dd>
          <dt className={DT}>Type</dt>
          <dd className="text-ink">{g.kind}</dd>
          {characterId && (
            <>
              <dt className={DT}>Character</dt>
              <dd>
                <Link href={`/characters/${characterId}`} className={LINK}>
                  {String(g.inputs.characterName ?? "character")}
                </Link>
              </dd>
            </>
          )}
          {keyframeId && (
            <>
              <dt className={DT}>Keyframe</dt>
              <dd>
                <Link href={`/library/${keyframeId}`} className={LINK}>
                  keyframe image
                </Link>
              </dd>
            </>
          )}
          {settings.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className={DT}>{LABELS[k] ?? k}</dt>
              <dd className="min-w-0 text-ink">{k === "ratio" && v === null && startAsset ? "From start image" : <Value v={v} />}</dd>
            </div>
          ))}
          <dt className={DT}>Estimated</dt>
          <dd className="font-mono tabular-nums text-ink">{formatUsd(g.estCostMicros)}</dd>
          <dt className={DT}>Actual</dt>
          <dd className="font-mono tabular-nums text-ink">{g.costMicros != null ? formatUsd(g.costMicros) : g.status === "failed" ? "Not charged" : "—"}</dd>
          <dt className={DT}>Started</dt>
          <dd className="text-ink">{new Date(g.createdAt).toLocaleString()}</dd>
          {g.completedAt && (
            <>
              <dt className={DT}>Finished</dt>
              <dd className="text-ink">{new Date(g.completedAt).toLocaleString()}</dd>
            </>
          )}
          {!g.parentId && typeof g.inputs.revisionOf === "string" && (
            <>
              <dt className={DT}>Edit of</dt>
              <dd>
                <Link href={`/edit/${g.inputs.revisionOf}`} className={LINK}>
                  an uploaded image
                </Link>
              </dd>
            </>
          )}
          {g.parentId && (
            <>
              <dt className={DT}>{typeof g.inputs.editOf === "string" || typeof g.inputs.revisionOf === "string" ? "Edit of" : "Re-run of"}</dt>
              <dd>
                <Link href={`/library/${g.parentId}`} className={LINK}>
                  earlier generation
                </Link>
              </dd>
            </>
          )}
        </dl>
      </Card>

      {startAsset && (
        <div className="space-y-2">
          <p className={HEADING}>Start frame</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={startAsset.url} alt="Start frame" className="h-24 rounded-control border border-line object-cover" />
        </div>
      )}

      <div className="space-y-2.5">
        <p className={HEADING}>Folders</p>
        {inFolders.length === 0 && <p className="text-caption text-ink-faint">Not in any folder.</p>}
        <ul className="space-y-1">
          {inFolders.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2 rounded-control border border-line bg-surface-2/70 py-1 pr-1 pl-3">
              <Link href={folderHref(f)} className="truncate text-ink hover:text-accent-strong">
                {f.name}
              </Link>
              <form action={removeFromFolderAction}>
                <input type="hidden" name="folderId" value={f.id} />
                <input type="hidden" name="generationId" value={g.id} />
                <IconButton type="submit" icon="x" label="Remove" variant="ghost" size="sm" tip="end" />
              </form>
            </li>
          ))}
        </ul>
        {otherFolders.length > 0 ? (
          <form action={addToFolderAction} className="flex items-center gap-2">
            <input type="hidden" name="generationId" value={g.id} />
            <Select name="folderId" aria-label="Folder" className="min-w-0 flex-1">
              {otherFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
            <IconButton type="submit" icon="plus" label="Add" variant="primary" tip="end" />
          </form>
        ) : (
          allFolders.length === 0 && <p className="text-caption text-ink-faint">Create folders on the Library page.</p>
        )}
      </div>
    </DetailModal>
  );
}

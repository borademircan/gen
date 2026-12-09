import Link from "next/link";
import type { AssetView, GenerationView } from "@/lib/generations";
import { Badge, Spinner as KitSpinner } from "@/components/ui";
import { formatUsd } from "@/lib/pricing";
import { CancelJobButton } from "./cancel-job-button";

// Plain component (no hooks), used by both server pages and client screens.

export function Spinner({ className = "h-6 w-6" }: { className?: string }) {
  return <KitSpinner className={`text-accent-strong ${className}`} />;
}

/** What to show while there's no output yet. */
export function PendingState({ status, kind }: { status: GenerationView["status"]; kind: GenerationView["kind"] }) {
  if (status === "failed") return <span>Failed</span>;
  const what = kind === "lipsync" ? "talking clip" : kind === "tts" ? "voice" : kind === "train" ? "likeness" : kind === "llm" ? "text" : kind;
  // A talking clip stays queued while its voice track is made first.
  const label =
    status === "queued" ? (kind === "lipsync" ? "Making the voice…" : "Queued…") : status === "finalizing" ? "Saving…" : `Generating ${what}…`;
  return (
    <span role="status" className="flex flex-col items-center gap-3 text-caption text-ink-muted">
      <Spinner />
      {label}
    </span>
  );
}

/**
 * The asset's own shape (portrait, landscape, square) from its stored size, so nothing is cropped
 * and the space is reserved before it loads. Unknown sizes fall back to the media's natural shape.
 */
function shapeOf(asset: AssetView): React.CSSProperties | undefined {
  return asset.width && asset.height ? { aspectRatio: `${asset.width} / ${asset.height}` } : undefined;
}

export function AssetPreview({ asset, alt, controls = false, text }: { asset: AssetView; alt: string; controls?: boolean; text?: unknown }) {
  if (asset.type === "text") {
    // What a Read image node wrote (kept on the job as outputText).
    return (
      <p className={`whitespace-pre-wrap p-4 text-body text-ink-soft ${controls ? "" : "line-clamp-[12]"}`}>{typeof text === "string" ? text : "Text"}</p>
    );
  }
  if (asset.type === "audio") {
    return <audio src={asset.url} controls preload="none" className="w-full p-3" />;
  }
  // On the detail page (controls) tall media is capped to the screen and shown whole.
  const size = controls ? "max-h-[80vh]" : "";
  if (asset.type === "video") {
    // Our /media route makes a still poster frame, so grid cards load no video at all.
    const poster = asset.url.startsWith("/media/") ? `${asset.url}?w=800` : undefined;
    return (
      <video
        // "#t=0.1" makes browsers paint a first frame as the thumbnail instead of black (no poster).
        src={controls || poster ? asset.url : `${asset.url}#t=0.1`}
        poster={poster}
        controls={controls}
        muted={!controls}
        loop={!controls}
        playsInline
        preload={poster && !controls ? "none" : "metadata"}
        style={shapeOf(asset)}
        className={`w-full bg-black object-contain ${asset.width && asset.height ? "" : "aspect-video"} ${size}`}
      />
    );
  }
  // Grid cards use the /media route's smaller copy; the detail page (controls) shows the original.
  const src = !controls && asset.url.startsWith("/media/") ? `${asset.url}?w=800` : asset.url;
  return (
    // Plain <img>: media is served by our own /media route or R2, not next/image.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} loading={controls ? undefined : "lazy"} decoding="async" style={shapeOf(asset)} className={`h-auto w-full bg-black object-contain ${size}`} />
  );
}

export function StatusText({ g }: { g: GenerationView }) {
  const warning = g.status === "succeeded" && typeof g.inputs.soundWarning === "string" ? g.inputs.soundWarning : null;
  return (
    <>
      <p data-status={g.status} className="flex min-w-0 items-center gap-2">
        <Badge dot tone={g.status === "failed" ? "danger" : g.status === "succeeded" ? "success" : "warning"}>
          {g.status}
        </Badge>
        {g.error && <span className="min-w-0 text-danger">{g.error}</span>}
      </p>
      {warning && (
        <p role="status" className="text-warning">
          {warning}
        </p>
      )}
    </>
  );
}

/** `overlay` sits on top of the card (the Library's select mode puts its checkbox there). */
export function GenerationCard({ g, overlay }: { g: GenerationView; overlay?: React.ReactNode }) {
  return (
    <li className="group relative overflow-hidden rounded-card border border-line bg-surface-2/80 shadow-card transition-colors duration-(--dur-base) hover:border-line-strong">
      {overlay}
      <Link href={`/library/${g.id}`} className="block">
        {g.assets.length > 0 ? (
          <div className={g.assets.length > 1 ? "grid grid-cols-2 gap-px" : ""}>
            {g.assets.map((a) => (
              <AssetPreview key={a.id} asset={a} alt={g.prompt} text={g.inputs.outputText} />
            ))}
          </div>
        ) : (
          <div className={`flex items-center justify-center bg-surface-1 bg-dots ${g.kind === "video" ? "aspect-video" : "aspect-square"}`}>
            <PendingState status={g.status} kind={g.kind} />
          </div>
        )}
      </Link>
      <div className="space-y-2 p-3.5 text-caption">
        <p className="line-clamp-2 text-body text-ink">{g.prompt}</p>
        <p className="font-mono text-micro text-ink-muted">
          {g.modelName} · {g.costMicros != null ? formatUsd(g.costMicros) : `≈ ${formatUsd(g.estCostMicros)}`}
        </p>
        <div className="flex items-center justify-between gap-2">
          <StatusText g={g} />
          {(g.status === "queued" || g.status === "running") && <CancelJobButton id={g.id} />}
        </div>
      </div>
    </li>
  );
}

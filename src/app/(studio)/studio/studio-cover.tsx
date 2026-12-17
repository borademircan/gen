import type { StudioCover as Cover } from "@/lib/studio";

/**
 * A Studio video's first scene filling its tile: the picture, the clip's frame where the scene
 * starts (the browser loads just enough of the file to draw it), or the colour or title card.
 */
export function StudioCover({ cover, className = "" }: { cover: Cover; className?: string }) {
  const stored = (cover.type === "image" || cover.type === "video") && cover.url.startsWith("/media/");
  // A stored picture, or a clip used from its start: the server's small copy (a clip's is its first
  // frame), instead of the full file or a video the browser must open to draw one frame.
  if (cover.type === "image" || (stored && cover.type === "video" && cover.at < 0.05)) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={stored ? `${cover.url}?w=800` : cover.url} alt="" loading="lazy" className={`absolute inset-0 size-full object-cover ${className}`} />;
  }
  if (cover.type === "video") {
    return <video src={`${cover.url}#t=${cover.at.toFixed(2)}`} preload="metadata" muted playsInline className={`absolute inset-0 size-full object-cover ${className}`} />;
  }
  return (
    <div style={{ background: cover.color, color: cover.textColor }} className={`absolute inset-0 flex items-center justify-center p-4 text-center text-body font-semibold ${className}`}>
      {cover.text && <span className="line-clamp-3">{cover.text}</span>}
    </div>
  );
}

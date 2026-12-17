import type { StudioCover as Cover } from "@/lib/studio";

/**
 * A Studio video's first scene filling its tile: the picture, the clip's frame where the scene
 * starts (the browser loads just enough of the file to draw it), or the colour or title card.
 */
export function StudioCover({ cover, className = "" }: { cover: Cover; className?: string }) {
  if (cover.type === "image") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={cover.url} alt="" loading="lazy" className={`absolute inset-0 size-full object-cover ${className}`} />;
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

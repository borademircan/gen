"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Icon, IconButton } from "@/components/ui";
import type { EpisodeContent as Content } from "@/lib/calendar";
import { channelLabel, ITEM_ROLES, VERSION_CHANNELS, type EpisodeItemKind, type ItemRole } from "@/lib/calendar-shared";
import { DesignThumb } from "../../../designs/design-thumb";
import { StudioCover } from "../../../studio/studio-cover";

const ROLE_LABEL: Record<ItemRole, string> = { video: "Video", thumbnail: "Thumbnail", voice: "Voice", other: "Other" };
/** Where an item's finished file is: a library result's own, or a design's export or a Studio video's render. */
type Out = { label: string; result?: string; file?: string | null; missing?: string };

const preview = (url: string) => (url.startsWith("/media/") ? `${url}?w=800` : url);

/**
 * What the episode is made of, the video first: each item links to where it lives, and the cross
 * takes it off the episode (the item itself stays).
 */
export function EpisodeContent({ episodeId, content, platforms }: { episodeId: string; content: Content; /** The episode's channels, for "For". */ platforms: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function put(key: string, body: Record<string, unknown>, failed: string) {
    setBusy(key);
    const res = await fetch(`/api/episodes/${episodeId}/items`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(null);
    if (!res?.ok) return alert(failed);
    router.refresh();
  }
  const remove = (kind: EpisodeItemKind, id: string, platform: string) => put(`${kind}:${id}:${platform}`, { kind, id, on: false, platform }, "Couldn't take it off. Try again.");
  const moveTo = (kind: EpisodeItemKind, id: string, from: string, platform: string) => put(`${kind}:${id}:${from}`, { kind, id, on: true, from, platform }, "Couldn't change its channel. Try again.");
  // The episode's channels, plus any an item is already set to (a channel taken off the episode since).
  const channels = [...new Set([...platforms, ...content.items.map((i) => i.platform).filter(Boolean)])];

  function tile(kind: EpisodeItemKind, id: string): { href: string; name: string; picture: ReactNode; out: Out } | null {
    if (kind === "design") {
      const d = content.designs.find((x) => x.id === id);
      if (!d) return null;
      const m = content.made[id];
      return {
        href: `/designs/${id}`,
        name: d.name,
        out: m ? { label: "Exported image", result: `/library/${m.id}`, file: m.url } : { label: "Exported image", missing: "Not exported yet" },
        picture: (
          <div className="flex size-full items-center justify-center bg-dots p-2">
            <DesignThumb doc={d.doc} images={content.designImages} className="max-h-full rounded-control" />
          </div>
        ),
      };
    }
    if (kind === "studio") {
      const p = content.studio.find((x) => x.id === id);
      if (!p) return null;
      const m = content.made[id];
      return {
        href: `/studio/${id}`,
        name: p.name,
        picture: p.cover ? <StudioCover cover={p.cover} className="object-contain!" /> : <Icon name="studio" className="m-auto size-8 text-ink-faint" />,
        out: m ? { label: "Rendered video", result: `/library/${m.id}`, file: m.url } : { label: "Rendered video", missing: "Not rendered yet" },
      };
    }
    const g = content.generations.find((x) => x.id === id);
    if (!g) return null;
    const a = g.assets[0];
    const picture =
      a && (a.type === "image" || (a.type === "video" && a.url.startsWith("/media/"))) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview(a.url)} alt="" loading="lazy" className="size-full object-contain" />
      ) : (
        <Icon name={g.kind === "tts" ? "voice" : g.kind === "image" ? "image" : "video"} className="m-auto size-8 text-ink-faint" />
      );
    return {
      href: `/library/${id}`,
      name: g.prompt || g.modelName,
      picture,
      out: { label: g.kind === "tts" ? "Audio" : a?.type === "video" ? "Video" : "Image", file: a?.url ?? null, missing: a ? undefined : "Not finished yet" },
    };
  }

  if (!content.items.length) {
    return (
      <p className="rounded-card border border-dashed border-line-strong px-4 py-5 text-caption text-ink-faint">
        Nothing linked yet. On a tile in your library, Designs or Video studio, use the calendar button (<Icon name="calendar" className="inline size-3.5" />) to add it to this episode.
      </p>
    );
  }

  // General items first, then each channel's own, each by role.
  const items = ["", ...channels].flatMap((ch) => ITEM_ROLES.flatMap((role) => content.items.filter((i) => i.role === role && i.platform === ch)));
  return (
    <ul className="grid grid-cols-1 gap-5 @md:grid-cols-2 @2xl:grid-cols-3">
      {items.map((i) => {
        const t = tile(i.kind, i.id);
        if (!t) return null;
        return (
          <li key={`${i.kind}:${i.id}:${i.platform}`} className="group relative min-w-0">
            <Link href={t.href} className="block space-y-2">
              <div className="relative flex aspect-[4/5] overflow-hidden rounded-card border border-line bg-black group-hover:border-line-strong">
                {t.picture}
              </div>
              <div>
                <p className="text-caption text-ink-muted">
                  {ROLE_LABEL[i.role]}
                  {i.platform && <span className="ml-1.5 rounded-full bg-white/[0.08] px-1.5 py-px text-micro text-ink-soft">{channelLabel(i.platform)}</span>}
                </p>
                <p className="truncate text-body text-ink-soft" title={t.name}>
                  {t.name}
                </p>
              </div>
            </Link>
            <OutLinks out={t.out} />
            <label className="mt-1.5 flex items-center gap-1.5 text-caption text-ink-muted">
              For
              <select
                value={i.platform}
                disabled={busy === `${i.kind}:${i.id}:${i.platform}`}
                onChange={(e) => void moveTo(i.kind, i.id, i.platform, e.target.value)}
                aria-label={`Which channel ${t.name} is for`}
                className="h-7 min-w-0 flex-1 rounded-control border border-line bg-surface-2 px-1.5 text-caption text-ink outline-none focus:border-line-focus"
              >
                <option value="">Every channel</option>
                {channels.map((k) => (
                  <option key={k} value={k}>
                    {channelLabel(k)}
                    {k.includes(":") ? "" : " only"}
                  </option>
                ))}
                {/* An Instagram trial's two versions (A/B tests): each version's own video. */}
                {i.role === "video" &&
                  channels.includes("instagram") &&
                  VERSION_CHANNELS.filter((k) => !channels.includes(k)).map((k) => (
                    <option key={k} value={k}>
                      {channelLabel(k)} (trial)
                    </option>
                  ))}
              </select>
            </label>
            <IconButton
              icon="x"
              label="Take off this episode"
              tip="bottom"
              variant="glass"
              size="sm"
              busy={busy === `${i.kind}:${i.id}:${i.platform}`}
              onClick={() => void remove(i.kind, i.id, i.platform)}
              className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            />
          </li>
        );
      })}
    </ul>
  );
}

/** Under a tile: the finished result in the library, and its file to open on its own. */
function OutLinks({ out }: { out: Out }) {
  if (out.missing) return <p className="mt-1 text-caption text-ink-faint">{out.missing}</p>;
  const link = "inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-caption text-ink-muted hover:border-line-strong hover:text-ink";
  return (
    <p className="mt-1.5 flex flex-wrap gap-1.5">
      {out.result && (
        <Link href={out.result} className={link} title={`${out.label} in your library`}>
          <Icon name="library" className="size-3.5" />
          {out.label}
        </Link>
      )}
      {out.file && (
        <a href={out.file} target="_blank" rel="noreferrer" className={link} title={`Open the ${out.label.toLowerCase()} file in a new tab`}>
          <Icon name="link" className="size-3.5" />
          Open file
        </a>
      )}
    </p>
  );
}

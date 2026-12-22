"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Icon, IconButton } from "@/components/ui";
import type { EpisodeContent as Content } from "@/lib/calendar";
import { ITEM_ROLES, type EpisodeItemKind, type ItemRole } from "@/lib/calendar-shared";
import { DesignThumb } from "../../../designs/design-thumb";
import { StudioCover } from "../../../studio/studio-cover";

const ROLE_LABEL: Record<ItemRole, string> = { video: "Video", thumbnail: "Thumbnail", voice: "Voice", other: "Other" };
/** Where an item's finished file is: a library result's own, or a design's export or a Studio video's render. */
type Out = { label: string; result?: string; file?: string | null; missing?: string };

const preview = (url: string) => (url.startsWith("/media/") ? `${url}?w=800` : url);

/**
 * What the episode is made of, grouped by role: each item links to where it lives, and the cross
 * takes it off the episode (the item itself stays).
 */
export function EpisodeContent({ episodeId, content }: { episodeId: string; content: Content }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  async function remove(kind: EpisodeItemKind, id: string) {
    setBusy(`${kind}:${id}`);
    const res = await fetch(`/api/episodes/${episodeId}/items`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, id, on: false }),
    }).catch(() => null);
    setBusy(null);
    if (!res?.ok) return alert("Couldn't take it off. Try again.");
    router.refresh();
  }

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
        picture: p.cover ? <StudioCover cover={p.cover} /> : <Icon name="studio" className="m-auto size-8 text-ink-faint" />,
        out: m ? { label: "Rendered video", result: `/library/${m.id}`, file: m.url } : { label: "Rendered video", missing: "Not rendered yet" },
      };
    }
    const g = content.generations.find((x) => x.id === id);
    if (!g) return null;
    const a = g.assets[0];
    const picture =
      a && (a.type === "image" || (a.type === "video" && a.url.startsWith("/media/"))) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview(a.url)} alt="" loading="lazy" className="size-full object-cover" />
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

  return (
    <div className="space-y-4">
      {ITEM_ROLES.map((role) => {
        const items = content.items.filter((i) => i.role === role);
        if (!items.length) return null;
        return (
          <div key={role} className="space-y-2">
            <h3 className="text-caption font-medium text-ink-muted">{ROLE_LABEL[role]}</h3>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {items.map((i) => {
                const t = tile(i.kind, i.id);
                if (!t) return null;
                return (
                  <li key={`${i.kind}:${i.id}`} className="group relative min-w-0">
                    <Link href={t.href} className="block space-y-1.5">
                      <div className="relative flex aspect-video overflow-hidden rounded-control border border-line bg-black">{t.picture}</div>
                      <p className="truncate text-body text-ink-soft" title={t.name}>
                        {t.name}
                      </p>
                    </Link>
                    <OutLinks out={t.out} />
                    <IconButton
                      icon="x"
                      label="Take off this episode"
                      tip="bottom"
                      variant="glass"
                      size="sm"
                      busy={busy === `${i.kind}:${i.id}`}
                      onClick={() => void remove(i.kind, i.id)}
                      className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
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

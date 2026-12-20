import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { assets } from "@/db/schema";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { publicUrl } from "@/lib/storage";
import { CompareView, type CompareItem } from "./compare-view";

// Side-by-side comparison of library images, from the link: /compare?i=<assetId>:<label>&i=…
// A label "Group/Name" puts the image in a group (e.g. "Headshot/Red"): pick the group, then the
// names to show. Up to 24 images.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ComparePage({ searchParams }: PageProps<"/compare">) {
  await requireUser();
  const sp = await searchParams;
  const raw = (Array.isArray(sp.i) ? sp.i : sp.i ? [sp.i] : []).slice(0, 24);
  const wanted = raw.flatMap((s) => {
    const at = s.indexOf(":");
    const id = (at < 0 ? s : s.slice(0, at)).trim();
    return UUID.test(id) ? [{ id, label: (at < 0 ? "" : s.slice(at + 1)).trim().slice(0, 80) }] : [];
  });
  const title = typeof sp.title === "string" ? sp.title.slice(0, 80) : "Compare";
  const rows = wanted.length ? await db().select().from(assets).where(inArray(assets.id, wanted.map((w) => w.id))) : [];
  const items: CompareItem[] = wanted.flatMap((w, n) => {
    const a = rows.find((r) => r.id === w.id && r.type === "image");
    if (!a) return [];
    const [group, name] = w.label.includes("/") ? [w.label.slice(0, w.label.indexOf("/")), w.label.slice(w.label.indexOf("/") + 1)] : ["", w.label || `Image ${n + 1}`];
    return [{ key: `${n}`, generationId: a.generationId, url: publicUrl(a.storageKey), width: a.width ?? 1, height: a.height ?? 1, group: group.trim(), name: name.trim() }];
  });

  return (
    <div>
      <PageHeader icon="grid" eyebrow="Compare" title={title} />
      {items.length === 0 ? (
        <EmptyState icon="image" title="Nothing to compare.">
          Open this page from a link that lists images: /compare?i=&lt;asset id&gt;:&lt;label&gt;&amp;i=…
        </EmptyState>
      ) : (
        <CompareView items={items} />
      )}
    </div>
  );
}

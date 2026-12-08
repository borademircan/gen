import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { assetView, getEditableUpload, inpaintModels, listGenerations, reviseModels } from "@/lib/generations";
import { estimateImageMicros, formatUsd } from "@/lib/pricing";
import { ImageEditor } from "../../library/[id]/edit/image-editor";

// Edit image, started from any image: a generated one goes to its result's editor, an uploaded one is edited here.
export default async function EditImagePage({ params }: PageProps<"/edit/[assetId]">) {
  const { assetId } = await params;
  const user = await requireUser();
  const upload = await getEditableUpload(assetId);
  if (!upload) {
    const [a] = /^[0-9a-f-]{36}$/i.test(assetId) ? await db().select().from(schema.assets).where(eq(schema.assets.id, assetId)) : [];
    if (!a?.generationId || a.type !== "image") notFound();
    const [g] = await db().select({ privateTo: schema.generations.privateTo }).from(schema.generations).where(eq(schema.generations.id, a.generationId));
    if (!g || (g.privateTo && g.privateTo !== user.id)) notFound();
    redirect(`/library/${a.generationId}/edit?asset=${a.id}`);
  }

  const current = assetView(upload);
  const [versions, revise, inpaint] = await Promise.all([listGenerations({ revisionOf: current.id, limit: 50 }), reviseModels(), inpaintModels()]);
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-3 text-sm text-white/50">
          <Link href="/edit" className="hover:text-white">
            ← Pick another image
          </Link>
        </div>
        <h1 className="text-xl font-semibold">Edit image</h1>
        <p className="text-sm text-white/60">An image you uploaded. Each change is saved as a new image in the library.</p>
      </div>
      <ImageEditor
        key={current.id}
        editUrl={`/api/uploads/${current.id}/edit`}
        images={[current]}
        current={current}
        reviseModels={revise.map((m) => ({ id: m.id, name: m.name, price: formatUsd(estimateImageMicros(m.pricing, null, 1)) }))}
        inpaintModels={inpaint.map((m) => ({ id: m.id, name: m.name, usd: m.pricing.usd, perMegapixel: m.pricing.unit === "megapixel" }))}
        versions={versions}
      />
    </div>
  );
}

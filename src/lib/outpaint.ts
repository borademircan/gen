import "server-only";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { InputError } from "@/lib/generations";
import { planOutpaint, type OutpaintShape } from "@/lib/outpaint-shape";
import { putObject, readObject } from "@/lib/storage";

/** How far the redrawn area reaches into the original, so the seam blends. */
const OVERLAP_PX = 8;

/**
 * Extending an image (outpainting) is inpainting on a bigger canvas: the original is centred on it
 * with its edges stretched outwards, and the mask is white wherever new picture is needed.
 * Both are stored under masks/, so they stay out of the image pickers and the Uploads view.
 */
export async function prepareOutpaint(user: User, image: { storageKey: string }, shape: OutpaintShape): Promise<{ imageAssetId: string; maskAssetId: string }> {
  const src = sharp(await readObject(image.storageKey)).rotate();
  const meta = await src.metadata();
  const w = meta.autoOrient?.width ?? meta.width;
  const h = meta.autoOrient?.height ?? meta.height;
  if (!w || !h) throw new InputError("Couldn't read that image's size");
  const plan = planOutpaint(w, h, shape);
  if (!plan) throw new InputError("The image already has that shape. Pick another one, or Zoom out.");

  const inner = await src.resize(plan.innerWidth, plan.innerHeight, { fit: "fill" }).png().toBuffer();
  const canvas = await sharp(inner)
    .extend({
      top: plan.top,
      left: plan.left,
      bottom: plan.height - plan.innerHeight - plan.top,
      right: plan.width - plan.innerWidth - plan.left,
      // The edge pixels carried outwards: a neutral start the model paints over.
      extendWith: "copy",
    })
    .png()
    .toBuffer();

  // Black keeps the original, white is redrawn; the original's own edge is redrawn a little too.
  const keepW = Math.max(1, plan.innerWidth - 2 * OVERLAP_PX);
  const keepH = Math.max(1, plan.innerHeight - 2 * OVERLAP_PX);
  const keep = await sharp({ create: { width: keepW, height: keepH, channels: 3, background: "#000" } }).png().toBuffer();
  const mask = await sharp({ create: { width: plan.width, height: plan.height, channels: 3, background: "#fff" } })
    .composite([{ input: keep, left: plan.left + OVERLAP_PX, top: plan.top + OVERLAP_PX }])
    .png()
    .toBuffer();

  const id = randomUUID();
  const rows = [
    { key: `masks/${id}-canvas.png`, data: canvas },
    { key: `masks/${id}.png`, data: mask },
  ];
  await Promise.all(rows.map((r) => putObject(r.key, r.data, "image/png")));
  const saved = await db()
    .insert(schema.assets)
    .values(rows.map((r) => ({ uploadedBy: user.id, type: "image" as const, storageKey: r.key, contentType: "image/png", width: plan.width, height: plan.height })))
    .returning({ id: schema.assets.id, storageKey: schema.assets.storageKey });
  const byKey = (k: string) => saved.find((s) => s.storageKey === k)!.id;
  return { imageAssetId: byKey(rows[0].key), maskAssetId: byKey(rows[1].key) };
}

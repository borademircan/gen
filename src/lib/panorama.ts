import sharp from "sharp";
import { falRun, uploadToFal } from "@/lib/providers/fal";

// 360° panoramas: an equirectangular image's left and right edges are the same line in the world,
// but an image model draws them independently, so they don't meet. Sealing the seam: shift the
// image half-way round (the join moves to the middle), repaint a narrow strip there with the same
// 360° LoRA (everything outside the strip is pasted back unchanged), then shift it back.

/** The repainted strip, as a share of the width. */
const STRIP = 0.12;
export const SEAM_ENDPOINT = "fal-ai/flux-lora-fill";

/** Moves the image sideways by half its width, wrapping round (doing it twice gives the original back). */
export async function halfTurn(data: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const img = sharp(data);
  const { width, height } = await img.metadata();
  if (!width || !height) throw new Error("Couldn't read the panorama's size");
  const half = Math.floor(width / 2);
  const left = await sharp(data).extract({ left: 0, top: 0, width: half, height }).png().toBuffer();
  const right = await sharp(data).extract({ left: half, top: 0, width: width - half, height }).png().toBuffer();
  const out = await sharp({ create: { width, height, channels: 3, background: "#000" } })
    .composite([
      { input: right, left: 0, top: 0 },
      { input: left, left: width - half, top: 0 },
    ])
    .png()
    .toBuffer();
  return { data: out, width, height };
}

/** A mask (white = repaint) covering a vertical strip down the middle. */
export async function seamMask(width: number, height: number): Promise<Buffer> {
  const strip = Math.max(16, Math.round((width * STRIP) / 16) * 16);
  const white = await sharp({ create: { width: strip, height, channels: 3, background: "#fff" } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: "#000" } })
    .composite([{ input: white, left: Math.round((width - strip) / 2), top: 0 }])
    .png()
    .toBuffer();
}

/**
 * Makes a panorama's left and right edges meet. Returns the sealed image as PNG, plus its size
 * (what the fill step is billed on).
 */
export async function sealPanoramaSeam(
  data: Buffer,
  o: { prompt: string; lora: { url: string; scale: number } },
): Promise<{ data: Buffer; width: number; height: number }> {
  const turned = await halfTurn(data);
  const [imageUrl, maskUrl] = await Promise.all([
    uploadToFal({ data: turned.data, contentType: "image/png" }, "panorama.png"),
    uploadToFal({ data: await seamMask(turned.width, turned.height), contentType: "image/png" }, "seam-mask.png"),
  ]);
  const res = await falRun<{ images?: { url: string }[] }>(SEAM_ENDPOINT, {
    prompt: o.prompt,
    image_url: imageUrl,
    mask_url: maskUrl,
    loras: [{ path: o.lora.url, scale: o.lora.scale }],
    paste_back: true,
    resize_to_original: true,
    output_format: "png",
    num_images: 1,
    enable_safety_checker: false,
  });
  const url = res.images?.[0]?.url;
  if (!url) throw new Error("fal returned no image for the seam");
  const filled = Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(120_000) })).arrayBuffer());
  // Back to the original framing, at the original size.
  const sized = await sharp(filled).resize(turned.width, turned.height, { fit: "fill" }).png().toBuffer();
  const back = await halfTurn(sized);
  return { data: back.data, width: back.width, height: back.height };
}

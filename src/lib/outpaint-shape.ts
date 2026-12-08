// Outpainting (Edit image → "Extend the image"): the bigger canvas the image is placed on.
// Pure maths, shared by the editor (to show the price) and the server (to build the image and mask).

export const OUTPAINT_SHAPES = {
  zoom: "Zoom out (1.5× each way)",
  "16:9": "Wider, 16:9",
  "4:3": "Wider, 4:3",
  "1:1": "Square",
  "3:4": "Taller, 3:4",
  "9:16": "Taller, 9:16",
} as const;
export type OutpaintShape = keyof typeof OUTPAINT_SHAPES;

/** Biggest canvas sent, in pixels (fal's FLUX Fill bills per started megapixel). */
export const OUTPAINT_MAX_PIXELS = 4_000_000;

export type OutpaintPlan = {
  /** The new canvas. */
  width: number;
  height: number;
  /** Where the (possibly scaled) original sits on it, and its size there. */
  left: number;
  top: number;
  innerWidth: number;
  innerHeight: number;
};

const even16 = (n: number) => Math.max(16, Math.round(n / 16) * 16);

/**
 * The canvas for extending a w×h image to a shape, with the original centred. Null when the image
 * already has that shape (there's nothing to add). Scaled down to stay under OUTPAINT_MAX_PIXELS.
 */
export function planOutpaint(w: number, h: number, shape: OutpaintShape): OutpaintPlan | null {
  if (!(w > 0 && h > 0)) return null;
  let W: number;
  let H: number;
  if (shape === "zoom") {
    W = w * 1.5;
    H = h * 1.5;
  } else {
    const [a, b] = shape.split(":").map(Number);
    const r = a / b;
    const cur = w / h;
    if (Math.abs(cur - r) / r < 0.02) return null;
    if (r > cur) {
      W = h * r;
      H = h;
    } else {
      W = w;
      H = w / r;
    }
  }
  const scale = Math.min(1, Math.sqrt(OUTPAINT_MAX_PIXELS / (W * H)));
  const width = even16(W * scale);
  const height = even16(H * scale);
  const innerWidth = Math.min(width, Math.round(w * scale));
  const innerHeight = Math.min(height, Math.round(h * scale));
  return {
    width,
    height,
    innerWidth,
    innerHeight,
    left: Math.floor((width - innerWidth) / 2),
    top: Math.floor((height - innerHeight) / 2),
  };
}

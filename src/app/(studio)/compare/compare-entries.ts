import type { CompareEntry } from "@/lib/compare";

// Shared by server and client components (the result page renders on the server).

type Media = { id: string; url: string; type: string; width: number | null; height: number | null };

/** The images and videos of a generation, as compare entries. */
export function compareEntries(assets: Media[], label: string, generationId: string | null): CompareEntry[] {
  const visual = assets.filter((a) => a.type === "image" || a.type === "video");
  const short = label.trim().replace(/\s+/g, " ").slice(0, 48) || "Untitled";
  return visual.map((a, n) => ({
    assetId: a.id,
    url: a.url,
    type: a.type as "image" | "video",
    width: a.width ?? 1,
    height: a.height ?? 1,
    label: visual.length > 1 ? `${short} (${n + 1})` : short,
    generationId,
  }));
}

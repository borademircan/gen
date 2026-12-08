import type { AssetView } from "@/lib/generations";

/** The small (800 px) copy of a stored image, for thumbnails. */
export const thumb = (a: Pick<AssetView, "url">) => (a.url.startsWith("/media/") ? `${a.url}?w=800` : a.url);

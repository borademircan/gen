"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { AssetView } from "@/lib/generations";
import { IconButton } from "../studio/studio-icons";

/** Upload a PNG, JPEG or WebP (it opens in the editor), or pick a recent library image. */
export function EditStart({ images }: { images: AssetView[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    setBusy(true);
    const body = new FormData();
    body.append("file", file);
    const res = await fetch("/api/uploads", { method: "POST", body }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as { asset?: { id: string }; error?: string } | null;
    if (!res?.ok || !data?.asset) {
      setBusy(false);
      setError(data?.error ?? "The upload didn't work. Try again.");
      return;
    }
    router.push(`/edit/${data.asset.id}`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
        <IconButton icon="upload" label={busy ? "Uploading…" : "Upload an image"} variant="primary" tip="bottom" disabled={busy} onClick={() => input.current?.click()} />
        <span className="text-sm text-white/60">{busy ? "Uploading…" : "PNG, JPEG or WebP, up to 20 MB"}</span>
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-sm text-white/60">Or pick one from the library</p>
        {images.length === 0 ? (
          <p className="text-sm text-white/40">No images yet.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
            {images.map((a) => (
              <li key={a.id}>
                <Link href={`/edit/${a.id}`} aria-label="Edit this image" className="block overflow-hidden rounded-md border border-white/10 hover:border-white/50">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.url.startsWith("/media/") ? `${a.url}?w=800` : a.url} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

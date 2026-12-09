"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { AssetView } from "@/lib/generations";
import { EmptyState, IconButton, Notice, Section } from "@/components/ui";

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
    <div className="flex flex-col gap-(--space-section)">
      <div className="space-y-3">
        <div className="glass-2 flex flex-wrap items-center gap-4 rounded-card border-dashed p-(--space-card)">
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
          <IconButton icon="upload" label={busy ? "Uploading…" : "Upload an image"} variant="flare" size="lg" tip="bottom" busy={busy} disabled={busy} onClick={() => input.current?.click()} />
          <span className="text-body text-ink-muted">{busy ? "Uploading…" : "PNG, JPEG or WebP, up to 20 MB"}</span>
        </div>
        {error && <Notice tone="danger">{error}</Notice>}
      </div>

      <Section title="Or pick one from the library">
        {images.length === 0 ? (
          <EmptyState icon="image" title="No images yet." />
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
            {images.map((a) => (
              <li key={a.id}>
                <Link
                  href={`/edit/${a.id}`}
                  aria-label="Edit this image"
                  className="block overflow-hidden rounded-control border border-line transition-[border-color,box-shadow] duration-(--dur-fast) hover:border-accent hover:shadow-glow"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.url.startsWith("/media/") ? `${a.url}?w=800` : a.url} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

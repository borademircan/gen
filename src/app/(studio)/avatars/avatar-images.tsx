"use client";

import type { AssetView } from "@/lib/generations";
import { thumb } from "./thumb";

/** Picks which of an avatar's images to generate with; the first is the default. */
export function AvatarImagePicker({
  images,
  value,
  onChange,
  name,
}: {
  images: AssetView[];
  value: string | undefined;
  onChange: (image: AssetView) => void;
  name: string;
}) {
  if (images.length < 2) return null;
  return (
    <div className="space-y-2">
      <p className="text-caption font-medium text-ink-muted">Image</p>
      <ul className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`${name}'s images`}>
        {images.map((img, i) => {
          const label = i === 0 ? `Image ${i + 1} (default)` : `Image ${i + 1}`;
          return (
            <li key={img.id}>
              <button
                type="button"
                role="radio"
                aria-checked={value === img.id}
                aria-label={label}
                data-tip={label}
                onClick={() => onChange(img)}
                className={`block rounded-control transition-opacity duration-(--dur-fast) ${value === img.id ? "ring-2 ring-accent ring-offset-2 ring-offset-surface-2" : "opacity-60 hover:opacity-100"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumb(img)} alt="" className="size-14 rounded-control object-cover" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

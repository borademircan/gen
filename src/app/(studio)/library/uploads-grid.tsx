"use client";

import type { AssetView } from "@/lib/generations";
import { IconLink } from "@/components/ui";

/** The Library's Uploads view: each uploaded image with an Edit action (opens the image editor). */
export function UploadsGrid({ images }: { images: AssetView[] }) {
  return (
    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {images.map((a) => (
        <li key={a.id} className="group relative rounded-card border border-line bg-surface-2/80 shadow-card transition-colors duration-(--dur-base) hover:border-line-strong">
          <a href={a.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-[inherit]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={a.url}
              alt="Uploaded image"
              loading="lazy"
              className="aspect-square w-full object-cover transition-transform duration-(--dur-slow) ease-out-soft group-hover:scale-[1.03]"
            />
          </a>
          <div className="absolute top-3 right-3">
            <IconLink href={`/edit/${a.id}`} icon="edit" label="Edit image" size="sm" tip="end" />
          </div>
        </li>
      ))}
    </ul>
  );
}

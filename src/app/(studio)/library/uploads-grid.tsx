"use client";

import Link from "next/link";
import type { AssetView } from "@/lib/generations";
import { Icon, tipAt } from "../studio/studio-icons";

/** The Library's Uploads view: each uploaded image with an Edit action (opens the image editor). */
export function UploadsGrid({ images }: { images: AssetView[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {images.map((a) => (
        <li key={a.id} className="relative rounded-xl border border-white/10">
          <a href={a.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.url} alt="Uploaded image" loading="lazy" className="aspect-square w-full object-cover" />
          </a>
          <div className="absolute right-2 top-2">
            <Link
              href={`/edit/${a.id}`}
              aria-label="Edit image"
              data-tip="Edit image"
              className={`${tipAt("end")} inline-flex size-8 items-center justify-center rounded-md bg-black/70 text-white/90 hover:bg-black hover:text-white`}
            >
              <Icon name="edit" />
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

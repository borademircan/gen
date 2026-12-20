"use client";

import { IconButton } from "@/components/ui";
import type { CharacterSummary } from "@/lib/characters";
import { deleteForeverAction, restoreCharacterAction } from "./trash-actions";

/** Characters → Trash: deleted characters, restorable until deleted for good. */
export function CharacterTrash({ items }: { items: CharacterSummary[] }) {
  return (
    <section aria-label="Trash" className="space-y-3 pt-4">
      <h2 className="text-lead font-medium text-ink">Trash</h2>
      <ul className="divide-y divide-line rounded-control border border-line">
        {items.map((c) => (
          <li key={c.id} className="flex items-center gap-3 px-3 py-2">
            {c.cover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.cover.url} alt="" className="size-10 rounded-control object-cover opacity-70" />
            ) : (
              <span className="size-10 rounded-control bg-surface-2" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body text-ink">{c.name}</span>
              <span className="text-caption text-ink-muted">
                {c.photoCount} photos{c.hasLora ? " · trained" : ""}
              </span>
            </span>
            <form action={restoreCharacterAction}>
              <input type="hidden" name="id" value={c.id} />
              <IconButton type="submit" icon="undo" label="Restore" tip="end" />
            </form>
            <form
              action={deleteForeverAction}
              onSubmit={(e) => {
                if (!window.confirm(`Delete ${c.name} for good, with their reference photos${c.hasLora ? " and trained model" : ""}? This can't be undone. Images and videos already made stay in the library.`)) e.preventDefault();
              }}
            >
              <input type="hidden" name="id" value={c.id} />
              <IconButton type="submit" icon="trash" label="Delete for good" variant="danger" tip="end" />
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}

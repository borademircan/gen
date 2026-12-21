import { requireUser } from "@/lib/auth";
import { listCharacters } from "@/lib/characters";
import { EmptyState, MediaCard, PageHeader, coverFor } from "@/components/ui";
import { PrivateMark, PrivateToggle } from "../private-toggle";
import { NewCharacterForm } from "./new-character-form";
import { CharacterTrash } from "./trash";

export default async function CharactersPage() {
  const user = await requireUser();
  const [list, trashed] = await Promise.all([listCharacters(user), listCharacters(user, { trashed: true })]);
  return (
    <div>
      <PageHeader icon="user" title="Characters" />
      <div className="grid gap-(--space-section) lg:grid-cols-[1fr_24rem]">
        <section aria-label="Characters" className="space-y-4">
          {list.length === 0 && (
            <EmptyState icon="character" title="No characters yet.">
              Create one with the form.
            </EmptyState>
          )}
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {list.map((c) => (
              <li key={c.id} className="space-y-2">
                <MediaCard
                  href={`/characters/${c.id}`}
                  src={c.cover?.url}
                  gradient={coverFor(c.id)}
                  title={<>{c.isPrivate && <PrivateMark />}{c.name}</>}
                  subtitle={`${c.photoCount} photos`}
                  action={c.mine && <PrivateToggle kind="character" id={c.id} isPrivate={c.isPrivate} size="sm" />}
                />
                {c.description && <p className="line-clamp-2 px-0.5 text-caption text-ink-muted">{c.description}</p>}
              </li>
            ))}
          </ul>
          {trashed.length > 0 && <CharacterTrash items={trashed} />}
        </section>
        <NewCharacterForm />
      </div>
    </div>
  );
}

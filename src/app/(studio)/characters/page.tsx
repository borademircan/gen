import { listCharacters } from "@/lib/characters";
import { EmptyState, MediaCard, PageHeader, coverFor } from "@/components/ui";
import { NewCharacterForm } from "./new-character-form";

export default async function CharactersPage() {
  const list = await listCharacters();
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
                  title={c.name}
                  subtitle={`${c.photoCount} photos`}
                />
                {c.description && <p className="line-clamp-2 px-0.5 text-caption text-ink-muted">{c.description}</p>}
              </li>
            ))}
          </ul>
        </section>
        <NewCharacterForm />
      </div>
    </div>
  );
}

import Link from "next/link";
import { listCharacters } from "@/lib/characters";
import { NewCharacterForm } from "./new-character-form";

export default async function CharactersPage() {
  const list = await listCharacters();
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_24rem]">
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-white/70">Characters</h2>
        {list.length === 0 && <p className="text-sm text-white/40">No characters yet. Create one with the form.</p>}
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((c) => (
            <li key={c.id} className="overflow-hidden rounded-xl border border-white/10 bg-white/5">
              <Link href={`/characters/${c.id}`} className="block">
                {c.cover && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.cover.url} alt={c.name} className="aspect-square w-full object-cover" />
                )}
                <div className="space-y-1 p-3 text-xs">
                  <p className="text-sm text-white/90">{c.name}</p>
                  {c.description && <p className="line-clamp-2 text-white/60">{c.description}</p>}
                  <p className="text-white/40">
                    {c.photoCount} photos
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <NewCharacterForm />
    </div>
  );
}

import Link from "next/link";
import { listAvatars } from "@/lib/avatars";
import { listModels } from "@/lib/generations";
import { listRecentImages } from "@/lib/uploads";
import { NewAvatarForm } from "./new-avatar-form";

export default async function AvatarsPage() {
  const [avatars, voiceModels, portraits] = await Promise.all([listAvatars(), listModels("tts"), listRecentImages(24)]);
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_24rem]">
      <section className="space-y-3">
        <h2 className="text-sm font-medium text-white/70">Avatars</h2>
        {avatars.length === 0 && <p className="text-sm text-white/40">No avatars yet. Create one: a face, a voice, and how they talk.</p>}
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {avatars.map((a) => (
            <li key={a.id} className="overflow-hidden rounded-xl border border-white/10 bg-white/5">
              <Link href={`/avatars/${a.id}`} className="block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.portrait.url} alt={a.name} className="aspect-square w-full object-cover" />
                <div className="space-y-1 p-3 text-xs">
                  <p className="text-sm text-white/90">{a.name}</p>
                  {a.bio && <p className="line-clamp-2 text-white/60">{a.bio}</p>}
                  <p className="text-white/40">Voice: {a.voiceLabel}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <NewAvatarForm
        portraits={portraits}
        voiceModels={voiceModels.map((m) => ({ id: m.id, name: m.name, voices: m.capabilities.voices ?? [] }))}
      />
    </div>
  );
}

import { requireUser } from "@/lib/auth";
import { listAvatars } from "@/lib/avatars";
import { listModels } from "@/lib/generations";
import { listRecentImages } from "@/lib/uploads";
import { EmptyState, MediaCard, PageHeader } from "@/components/ui";
import { PrivateMark, PrivateToggle } from "../private-toggle";
import { NewAvatarForm } from "./new-avatar-form";

export default async function AvatarsPage() {
  const user = await requireUser();
  const [avatars, voiceModels, portraits] = await Promise.all([listAvatars(user), listModels("tts"), listRecentImages(24)]);
  return (
    <div>
      <PageHeader icon="avatar" title="Avatars" />
      <div className="grid gap-(--space-section) lg:grid-cols-[1fr_24rem]">
        <section aria-label="Avatars" className="space-y-4">
          {avatars.length === 0 && (
            <EmptyState icon="avatar" title="No avatars yet.">
              Create one: a face, a voice, and how they talk.
            </EmptyState>
          )}
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {avatars.map((a) => (
              <li key={a.id} className="space-y-2">
                <MediaCard href={`/avatars/${a.id}`} src={a.portrait.url} title={<>{a.isPrivate && <PrivateMark />}{a.name}</>} subtitle={`Voice: ${a.voiceLabel}`} action={a.mine && <PrivateToggle kind="avatar" id={a.id} isPrivate={a.isPrivate} size="sm" />} />
                {a.bio && <p className="line-clamp-2 px-0.5 text-caption text-ink-muted">{a.bio}</p>}
              </li>
            ))}
          </ul>
        </section>
        <NewAvatarForm
          portraits={portraits}
          voiceModels={voiceModels.map((m) => ({ id: m.id, name: m.name, voices: m.capabilities.voices ?? [] }))}
        />
      </div>
    </div>
  );
}

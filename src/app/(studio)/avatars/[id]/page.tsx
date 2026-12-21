import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getAvatar } from "@/lib/avatars";
import { listGenerations, listModels } from "@/lib/generations";
import { listRecentImages } from "@/lib/uploads";
import { Icon, PageHeader, Section } from "@/components/ui";
import type { ModelOption } from "../../create-image";
import { TalkForm } from "../../talk/talk-form";
import { thumb } from "../thumb";
import { DeleteAvatar } from "./delete-avatar";
import { EditAvatar } from "./edit-avatar";
import { PrivateToggle } from "../../private-toggle";

export default async function AvatarPage({ params }: PageProps<"/avatars/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const a = await getAvatar(user, id);
  if (!a) notFound();
  const [talkModels, clips, voiceModels, portraits] = await Promise.all([
    listModels("lipsync"),
    listGenerations({ kind: "lipsync", avatarId: a.id, visibleTo: user.id, limit: 48 }),
    listModels("tts"),
    listRecentImages(24),
  ]);
  const option = (m: (typeof talkModels)[number]): ModelOption => ({
    id: m.id,
    name: m.name,
    description: m.description,
    tier: m.tier,
    pricing: m.pricing,
    capabilities: m.capabilities,
  });

  return (
    <div className="space-y-(--space-section)">
      <div className="flex flex-wrap items-end gap-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={thumb(a.portrait)} alt={a.name} className="size-24 rounded-card border border-line object-cover shadow-card" />
        <PageHeader
          className="mb-0 min-w-0 flex-1"
          eyebrow={
            <Link href="/avatars" className="inline-flex items-center gap-1 hover:text-ink">
              <Icon name="back" className="size-3.5" />
              Avatars
            </Link>
          }
          title={a.name}
          description={
            <>
              {a.bio && <span className="block text-ink-soft">{a.bio}</span>}
              <span className="block text-caption text-ink-faint">
                Voice: {a.voiceLabel} ({a.voiceModelName}){a.tone ? ` · Tone: ${a.tone}` : ""}
                {a.style ? ` · Style: ${a.style}` : ""}
              </span>
            </>
          }
          actions={
            <>
              <EditAvatar
                avatar={a}
                portraits={portraits}
                voiceModels={voiceModels.map((m) => ({ id: m.id, name: m.name, voices: m.capabilities.voices ?? [] }))}
              />
              {a.mine && <PrivateToggle kind="avatar" id={a.id} isPrivate={a.isPrivate} tip="top" />}
              <DeleteAvatar id={a.id} name={a.name} />
            </>
          }
        />
      </div>
      <Section title="New post">
        <TalkForm
          voiceModels={[]}
          talkModels={talkModels.map(option)}
          faces={[]}
          initial={clips}
          avatar={{ id: a.id, name: a.name, portrait: a.portrait, images: a.images, voiceModelId: a.voiceModelId, voice: a.voice, voiceLabel: a.voiceLabel }}
        />
      </Section>
    </div>
  );
}

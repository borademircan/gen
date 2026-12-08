import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getAvatar } from "@/lib/avatars";
import { listGenerations, listModels } from "@/lib/generations";
import { listRecentImages } from "@/lib/uploads";
import type { ModelOption } from "../../create-image";
import { TalkForm } from "../../talk/talk-form";
import { thumb } from "../thumb";
import { DeleteAvatar } from "./delete-avatar";
import { EditAvatar } from "./edit-avatar";

export default async function AvatarPage({ params }: PageProps<"/avatars/[id]">) {
  await requireUser();
  const { id } = await params;
  const a = await getAvatar(id);
  if (!a) notFound();
  const [talkModels, clips, voiceModels, portraits] = await Promise.all([
    listModels("lipsync"),
    listGenerations({ kind: "lipsync", avatarId: a.id, limit: 48 }),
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
    <div className="space-y-6">
      <Link href="/avatars" className="text-sm text-white/60 hover:text-white">
        ← Avatars
      </Link>
      <div className="flex flex-wrap items-start gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={thumb(a.portrait)} alt={a.name} className="h-24 w-24 rounded-xl object-cover" />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-xl font-semibold">{a.name}</h2>
          {a.bio && <p className="text-sm text-white/70">{a.bio}</p>}
          <p className="text-xs text-white/40">
            Voice: {a.voiceLabel} ({a.voiceModelName}){a.tone ? ` · Tone: ${a.tone}` : ""}
            {a.style ? ` · Style: ${a.style}` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <EditAvatar
            avatar={a}
            portraits={portraits}
            voiceModels={voiceModels.map((m) => ({ id: m.id, name: m.name, voices: m.capabilities.voices ?? [] }))}
          />
          <DeleteAvatar id={a.id} name={a.name} />
        </div>
      </div>
      <h3 className="font-medium">New post</h3>
      <TalkForm
        voiceModels={[]}
        talkModels={talkModels.map(option)}
        faces={[]}
        initial={clips}
        avatar={{ id: a.id, name: a.name, portrait: a.portrait, images: a.images, voiceModelId: a.voiceModelId, voice: a.voice, voiceLabel: a.voiceLabel }}
      />
    </div>
  );
}

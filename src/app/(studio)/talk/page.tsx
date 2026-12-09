import { listGenerations, listModels } from "@/lib/generations";
import { listRecentImages } from "@/lib/uploads";
import { PageHeader } from "@/components/ui";
import type { ModelOption } from "../create-image";
import { TalkForm } from "./talk-form";

const option = (m: Awaited<ReturnType<typeof listModels>>[number]): ModelOption => ({
  id: m.id,
  name: m.name,
  description: m.description,
  tier: m.tier,
  pricing: m.pricing,
  capabilities: m.capabilities,
});

export default async function TalkPage() {
  const [voiceModels, talkModels, faces, recent] = await Promise.all([
    listModels("tts"),
    listModels("lipsync"),
    listRecentImages(24),
    listGenerations({ kind: "lipsync", limit: 24 }),
  ]);
  return (
    <div>
      <PageHeader icon="talk" title="Talk" />
      <TalkForm voiceModels={voiceModels.map(option)} talkModels={talkModels.map(option)} faces={faces} initial={recent} />
    </div>
  );
}

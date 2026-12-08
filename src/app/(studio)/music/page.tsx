import { requireUser } from "@/lib/auth";
import { listGenerations } from "@/lib/generations";
import { SUNO_MODEL_ID } from "@/lib/music";
import { secret } from "@/lib/secrets";
import { MusicMaker } from "./music-maker";

export default async function MusicPage() {
  await requireUser();
  const songs = await listGenerations({ kind: "tts", modelId: SUNO_MODEL_ID, limit: 60 });
  return <MusicMaker initial={songs} hasKey={Boolean(secret("SUNO_API_KEY"))} />;
}

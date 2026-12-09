import { PageHeader } from "@/components/ui";
import { listGenerations, listModels } from "@/lib/generations";
import { VoiceForm, type VoiceModel } from "./voice-form";

export default async function VoicePage() {
  const [models, recent] = await Promise.all([listModels("tts"), listGenerations({ kind: "tts", speechOnly: true, limit: 40 })]);
  const voiceModels: VoiceModel[] = models.map((m) => {
    const eleven = m.provider === "elevenlabs" || m.endpoint.startsWith("fal-ai/elevenlabs/");
    return {
      id: m.id,
      name: m.name,
      description: m.description,
      usdPerKchar: m.pricing.usd,
      voices: m.capabilities.voices ?? [],
      maxChars: m.capabilities.maxChars ?? 3000,
      // ElevenLabs takes speeds from 0.7 to 1.2; Kokoro and the rest from 0.5 to 2.
      speed: eleven ? { min: 0.7, max: 1.2 } : { min: 0.5, max: 2 },
      // Only ElevenLabs called directly sends voice_settings (stability, similarity, style).
      voiceSettings: m.provider === "elevenlabs",
      // Eleven v3 takes only three stability settings.
      stabilityStep: m.endpoint === "eleven_v3" ? 0.5 : 0.05,
    };
  });
  return (
    <>
      <PageHeader icon="voice" title="Voice" description="Turn a script into speech. Results are saved to the library." />
      <VoiceForm models={voiceModels} initial={recent} />
    </>
  );
}

import type { Model } from "@/db/schema";
import { animationProvider } from "./animation";
import { byteplusProvider } from "./byteplus";
import { claudeProvider } from "./claude";
import { elevenlabsProvider } from "./elevenlabs";
import { falProvider } from "./fal";
import { mockProvider } from "./mock";
import { replicateProvider } from "./replicate";
import { studioProvider } from "./studio";
import { sunoProvider } from "./suno";
import type { ModelProvider } from "./types";

const providers: Record<Model["provider"], ModelProvider> = {
  fal: falProvider,
  byteplus: byteplusProvider,
  elevenlabs: elevenlabsProvider,
  claude: claudeProvider,
  replicate: replicateProvider,
  animation: animationProvider,
  studio: studioProvider,
  suno: sunoProvider,
  mock: mockProvider,
};

export function getProvider(name: Model["provider"]): ModelProvider {
  const p = providers[name];
  if (!p) throw new Error(`Unknown provider: ${name}`);
  return p;
}

export type { ModelProvider, ProviderOutput, ProviderResult } from "./types";

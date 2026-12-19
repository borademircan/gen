import type { EpisodeChoice } from "@/lib/calendar";
import type { ModelCapabilities, ModelPricing } from "@/db/schema";
import type { AssetView, GenerationView } from "@/lib/generations";
import type { DesignDoc } from "@/lib/design-doc";
import type { ProjectNode } from "@/lib/folders";
import type { StudioCover } from "@/lib/studio";

/** A model as the chat box needs it. */
export type DeckModel = {
  id: string;
  name: string;
  tier: "budget" | "premium";
  provider: string;
  endpoint: string;
  pricing: ModelPricing;
  capabilities: ModelCapabilities;
};

export type DeckCharacter = { id: string; name: string; coverUrl: string | null; hasLora: boolean; seedanceAssets: number };
export type DeckAvatar = { id: string; name: string; portrait: AssetView; voiceModelId: string; voice: string };
export type DeckApp = { slug: string; name: string; description: string };

/** What the home screen shows: one of the three views, or a project (optionally one of its folders). */
export type DeckView = { kind: "all" } | { kind: "private" } | { kind: "uploads" } | { kind: "project"; projectId: string; folderId: string | null };

/** Gallery filters, kept in the address bar. */
export type DeckFilters = { type: string | null; model: string | null; status: string | null; range: string | null; q: string | null };

/** What the chat box needs, on every page. */
export type ChatData = Pick<DeckData, "recentImages" | "models" | "characters" | "avatars" | "apps" | "keyframe" | "sunoReady">;

/** A design or Studio video shown as a gallery tile (yours: all of them in All work, the filed ones in a project). */
export type DeckWork =
  | { kind: "design"; id: string; name: string; updatedAt: string; doc: DesignDoc }
  | { kind: "studio"; id: string; name: string; updatedAt: string; scenes: number; length: string; ratio: string; cover: StudioCover | null }
  | { kind: "three"; id: string; name: string; updatedAt: string; status: "pending" | "ready" | "failed" };

export type DeckData = {
  /** Designs and Studio videos for this view and filters, newest edit first. */
  works: DeckWork[];
  /** Where the designs' pictures load from. */
  designImages: Record<string, string>;
  /** The projects and folders each tile is in, keyed "generation:<id>", "design:<id>" or "studio:<id>". */
  filed: Record<string, string[]>;
  /** Your episodes, for "Add to episode" on tiles. */
  episodeChoices: EpisodeChoice[];
  /** Which episodes each tile is in, keyed like `filed`. */
  inEpisodes: Record<string, string[]>;
  view: DeckView;
  filters: DeckFilters;
  items: GenerationView[];
  uploads: AssetView[];
  /** Recent pictures (generated and uploaded), for "Pick from library" in a slot. */
  recentImages: AssetView[];
  more: boolean;
  projects: ProjectNode[];
  models: { image: DeckModel[]; video: DeckModel[]; talk: DeckModel[]; tts: DeckModel[] };
  /** Every model's id and name, for the Model filter. */
  /** Models with library items this person can see, most used first. */
  modelNames: { id: string; name: string; kind: string; items: number }[];
  characters: DeckCharacter[];
  avatars: DeckAvatar[];
  apps: DeckApp[];
  keyframe: { pricing: ModelPricing } | null;
  sunoReady: boolean;
};

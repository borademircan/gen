import type { Model } from "@/db/schema";

// Inputs are stored on the generation row as JSON and passed back to the provider.
export type ImageInputs = {
  prompt: string;
  /** fal image_size preset (FLUX). */
  imageSize?: string | null;
  /** aspect_ratio (Nano Banana). */
  aspectRatio?: string | null;
  numImages: number;
  /** Consistent character (reference photos are loaded by the worker). */
  characterId?: string | null;
  characterName?: string | null;
  characterNote?: string | null;
  /** One-click apps: library images to edit or combine. */
  inputImageAssetIds?: string[] | null;
  /** Inpainting: the painted mask (white = redraw) for the one input image. */
  maskAssetId?: string | null;
  /** Trained LoRA (Phase 2b): fal-hosted weights URL and the word it was trained on. */
  loraUrl?: string | null;
  triggerWord?: string | null;
  /** What the person is ("woman"…), written after the trigger word. */
  loraSubject?: string | null;
  /** How strongly the LoRA is applied (likeness strength); 1 when unset. */
  loraScale?: number | null;
  /** LoRAs from Civitai / Hugging Face (canvas LoRA nodes), applied on top of the character's. */
  extraLoras?: ExtraLora[] | null;
};

/** A LoRA added from elsewhere: its weights link, strength, and the words that switch it on. */
export type ExtraLora = { url: string; scale: number; name?: string | null; triggerWords?: string | null };

/** Text-to-speech. */
export type TtsInputs = {
  text: string;
  voice: string;
  speed?: number;
  /** ElevenLabs direct only (voice_settings), each 0 to 1. */
  stability?: number;
  similarity?: number;
  style?: number;
  /** A short sample for the voice picker. */
  preview?: boolean;
};

/** Talking clip: a face image + a voice track → a lip-synced video. */
export type TalkInputs = {
  imageAssetId: string;
  /** Set once the voice track exists (uploaded, or when its speech job finishes). */
  audioAssetId: string | null;
  /** The speech job this clip waits for, when the voice is generated from a script. */
  audioGenerationId?: string | null;
  script?: string | null;
  avatarId?: string | null;
  avatarName?: string | null;
};

export type TrainingInputs = {
  characterId: string;
  characterName: string;
  steps: number;
  triggerWord: string;
  photoCount: number;
};

/** Likeness strength for trained LoRAs: the range accepted, and the choices the UI offers. */
export const LORA_SCALE = { min: 0.5, max: 1.5 } as const;
export const LORA_SCALE_CHOICES = [0.8, 0.9, 1, 1.1, 1.2, 1.3] as const;
/** Strength for added (style) LoRAs: usually below 1, so they don't swamp the character. */
export const EXTRA_LORA_SCALE = { min: 0, max: 2 } as const;
export const EXTRA_LORA_SCALE_CHOICES = [0.4, 0.6, 0.7, 0.8, 0.9, 1, 1.2] as const;

/** The prompt actually sent when a character is used. */
export function promptWithCharacter(i: ImageInputs): string {
  // Added LoRAs only work when their trigger words are in the prompt; they go right after the person.
  const extra = (i.extraLoras ?? []).map((l) => l.triggerWords?.trim()).filter(Boolean).join(", ");
  const prompt = extra ? `${extra}, ${i.prompt}` : i.prompt;
  if (!i.characterId) return prompt;
  if (i.loraUrl && i.triggerWord) {
    // The LoRA learned the person under the trigger word, so the prompt must contain it. Naming
    // what they are ("photo of <trigger> woman") ties the word to a person, which holds the face better.
    const lead = i.loraSubject ? `photo of ${i.triggerWord} ${i.loraSubject}` : i.triggerWord;
    return `${lead}, ${prompt}${i.characterNote ? ` (${i.characterNote})` : ""}`;
  }
  const note = i.characterNote ? ` (${i.characterNote})` : "";
  return `${prompt}\n\nThe main person is the same person shown in the reference images${note}. Keep their face and identity the same.`;
}

export type VideoInputs = {
  prompt: string;
  resolution?: string | null;
  /** null when the start image decides the aspect ratio. */
  ratio?: string | null;
  duration: number;
  generateAudio: boolean;
  /** Library asset used as the first frame (image-to-video). */
  startAssetId?: string | null;
  /** Library asset used as the last frame (needs a first frame; models with supportsEndImage). */
  endAssetId?: string | null;
  /** Seedance: BytePlus real-human asset ids sent as reference images (character videos). */
  referenceAssetIds?: string[];
  characterName?: string | null;
  /** Animation: your own voice-over lines (one per line) instead of Claude's. */
  voiceScript?: string | null;
  /** Animation: which parts of the sound are on (both when unset). */
  voiceOver?: boolean;
  music?: boolean;
  /** Animation: the chosen voice (default: ElevenLabs "George"), and uploaded tracks used instead of generated ones. */
  voiceModelId?: string;
  voice?: string;
  voiceAssetId?: string;
  musicAssetId?: string;
  /** Animation: who makes the background music (ElevenLabs through fal when unset). */
  musicEngine?: "elevenlabs" | "suno";
  /** Animation edit: the job whose page is changed (the prompt is the change), and the scene it's limited to. */
  editOf?: string;
  editScene?: { title: string; start: number; end: number } | null;
  /** 3D video: record this 3D page (lib/three) as it is, instead of Claude writing a new one. */
  threePageId?: string;
  /** 3D video: "best" has Claude think longer before writing the page (slower). */
  quality?: "fast" | "best";
};

export type ProviderOutput = {
  /** Remote URL to download from, or inline bytes. */
  url?: string;
  data?: Buffer;
  contentType: string;
  width?: number;
  height?: number;
  durationS?: number;
};

export type ProviderResult = {
  outputs: ProviderOutput[];
  /** Tokens the provider says it billed, when it reports them (BytePlus does). */
  billedTokens?: number;
  /** Images the provider's safety filter blacked out: left out of outputs, but still billed. */
  blocked?: number;
  /** What the job actually cost, when the provider works it out itself (animation voice-over). */
  costMicros?: number;
  /** Extra files kept with the job but not shown as outputs (an animation's editable source). */
  files?: { name: string; data: Buffer; contentType: string }[];
  /** Merged into the job's inputs when it succeeds (an animation's scenes). */
  meta?: Record<string, unknown>;
};

export type StartImage = { data: Buffer; contentType: string };

export type SubmitOptions = {
  webhookUrl?: string;
  /** Hashed user id, for providers that ask for an end-user identifier. */
  endUserId?: string;
  /** First frame for image-to-video, already loaded from storage. */
  startImage?: StartImage;
  /** Last frame, for models that end on a given image. */
  endImage?: StartImage;
  /** A character's reference photos, already loaded from storage. */
  referenceImages?: StartImage[];
  /** Inpainting mask, the same size as the image (white = redraw). */
  mask?: StartImage;
  /** LoRA training: a zip of the character's photos. */
  trainingArchive?: StartImage;
  /** Talking clips: the voice track, already loaded from storage. */
  audio?: StartImage;
};

/** Where a pending job is at the provider, when it says: waiting in its queue (with a place, if given) or being made. */
export type ProviderStage = { stage: "queued"; position?: number } | { stage: "running" };
export type CheckResult = { state: "pending"; progress?: ProviderStage } | { state: "done" } | { state: "failed"; error: string };

export interface ModelProvider {
  name: string;
  configured(): boolean;
  submit(model: Model, inputs: Record<string, unknown>, opts: SubmitOptions): Promise<{ jobId: string }>;
  check(model: Model, jobId: string, inputs: Record<string, unknown>): Promise<CheckResult>;
  result(model: Model, jobId: string, inputs: Record<string, unknown>): Promise<ProviderResult>;
}

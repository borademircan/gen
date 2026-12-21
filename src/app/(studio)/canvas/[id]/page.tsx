import type { Edge, Node } from "@xyflow/react";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { listAvatars } from "@/lib/avatars";
import { getCanvas, resultViews } from "@/lib/canvases";
import { listCharacters } from "@/lib/characters";
import { inpaintModels, listModels } from "@/lib/generations";
import { secret } from "@/lib/secrets";
import { listRecentImages, listRecentMedia } from "@/lib/uploads";
import type { ModelOption } from "../../create-image";
import { CanvasEditor } from "./editor";
import type { NodeData } from "./types";

export default async function CanvasPage({ params }: PageProps<"/canvas/[id]">) {
  const user = await requireUser();
  const canvas = await getCanvas(user, (await params).id);
  if (!canvas) notFound();
  const [image, video, lipsync, tts, chars, images, results, inpaint, audios, videos, avatars, train] = await Promise.all([
    listModels("image"),
    listModels("video"),
    listModels("lipsync"),
    listModels("tts"),
    listCharacters(user),
    listRecentImages(60),
    resultViews(canvas.results),
    inpaintModels(),
    listRecentMedia("audio"),
    listRecentMedia("video"),
    listAvatars(user),
    listModels("train"),
  ]);
  const opt = (m: Awaited<ReturnType<typeof listModels>>[number]): ModelOption => ({
    id: m.id,
    name: m.name,
    description: m.description,
    tier: m.tier,
    pricing: m.pricing,
    capabilities: m.capabilities,
  });
  return (
    <CanvasEditor
      id={canvas.id}
      name={canvas.name}
      isPrivate={Boolean(canvas.privateTo)}
      graph={canvas.graph as { nodes: Node<NodeData>[]; edges: Edge[]; viewport?: { x: number; y: number; zoom: number } }}
      results={results}
      models={{ image: image.map(opt), video: video.map(opt), lipsync: lipsync.map(opt), tts: tts.map(opt), suno: Boolean(secret("SUNO_API_KEY")), inpaint: inpaint.map(opt), train: train.map(opt) }}
      characters={chars.map((c) => ({ id: c.id, name: c.name, coverUrl: c.cover?.url ?? null }))}
      images={images}
      audios={audios}
      videos={videos}
      avatars={avatars.map((a) => ({ id: a.id, name: a.name, voiceLabel: a.voiceLabel, images: a.images.map((x) => ({ id: x.id, url: x.url })) }))}
    />
  );
}

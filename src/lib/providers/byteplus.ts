import { env } from "@/lib/env";
import { videoDimensions } from "@/lib/pricing";
import { secret } from "@/lib/secrets";
import type { ModelProvider, VideoInputs } from "./types";

// BytePlus ModelArk video generation (Seedance), called directly.
// API reference: docs.byteplus.com/docs/en/modelark/create-video-generation-task-api
//                docs.byteplus.com/docs/en/modelark/get-video-generation-task-api

// Task states from the get-task API.
type TaskStatus = "queued" | "running" | "succeeded" | "failed" | "expired" | "cancelled";

type Task = {
  id: string;
  status: TaskStatus;
  content?: { video_url?: string };
  duration?: number;
  resolution?: string;
  ratio?: string;
  error?: { code?: string; message?: string } | null;
  usage?: { completion_tokens?: number; total_tokens?: number };
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${env().BYTEPLUS_BASE_URL.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secret("BYTEPLUS_API_KEY")}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | undefined)?.error;
    // Each Seedance model has to be switched on once per BytePlus account before it can be used.
    if (err?.code === "ModelNotOpen") {
      throw new Error(
        "This Seedance model isn't activated on the BytePlus account. Activate it in the ModelArk console (Model activation), then re-run.",
      );
    }
    // Seedance refuses start frames that show a real person (code ...SensitiveContentDetected.PrivacyInformation).
    if (err?.code?.startsWith("InputImageSensitiveContentDetected")) {
      throw new Error(
        "Seedance won't animate images of real people. Use this start frame with Kling, Veo or Wan instead, or pick an image without a real person.",
      );
    }
    throw new Error(`BytePlus HTTP ${res.status}${err ? `: ${err.code ?? ""} ${err.message ?? ""}`.trimEnd() : ""}`);
  }
  return body as T;
}

const getTask = (id: string) => call<Task>(`/contents/generations/tasks/${encodeURIComponent(id)}`);

export const byteplusProvider: ModelProvider = {
  name: "byteplus",
  configured: () => Boolean(secret("BYTEPLUS_API_KEY")),

  async submit(model, inputs, { webhookUrl, endUserId, startImage, endImage }) {
    const v = inputs as VideoInputs;
    const refs = v.referenceAssetIds ?? [];
    // Prompts refer to reference images as "Image 1", "Image 2"… in the order they're sent.
    const who = refs.length
      ? ` ${v.characterName ?? "The person"} is the person shown in ${refs.length === 1 ? "Image 1" : `Images 1–${refs.length}`}.`
      : "";
    const prompt = who ? v.prompt.trim().replace(/[.!?]*$/, (p) => p || ".") : v.prompt;
    const content: object[] = [{ type: "text", text: `${prompt}${who}` }];
    for (const id of refs) {
      // Authorized real-human assets from the ModelArk asset library.
      content.push({ type: "image_url", image_url: { url: `asset://${id}` }, role: "reference_image" });
    }
    if (startImage) {
      // Base64 data URI with a lowercase format, as the API reference specifies.
      const fmt = startImage.contentType.split("/")[1]?.toLowerCase() ?? "png";
      content.push({
        type: "image_url",
        image_url: { url: `data:image/${fmt};base64,${startImage.data.toString("base64")}` },
        role: "first_frame",
      });
      if (endImage) {
        const efmt = endImage.contentType.split("/")[1]?.toLowerCase() ?? "png";
        content.push({ type: "image_url", image_url: { url: `data:image/${efmt};base64,${endImage.data.toString("base64")}` }, role: "last_frame" });
      }
    }
    const task = await call<{ id: string }>("/contents/generations/tasks", {
      method: "POST",
      body: JSON.stringify({
        model: model.endpoint,
        content,
        resolution: v.resolution,
        // With a start image the ratio follows the image ("adaptive").
        ratio: startImage || !v.ratio ? "adaptive" : v.ratio,
        duration: v.duration,
        generate_audio: v.generateAudio,
        watermark: false,
        ...(webhookUrl ? { callback_url: webhookUrl } : {}),
        ...(endUserId ? { safety_identifier: endUserId } : {}),
      }),
    });
    if (!task?.id) throw new Error("BytePlus returned no task id");
    return { jobId: task.id };
  },

  async check(_model, jobId) {
    const t = await getTask(jobId);
    switch (t.status) {
      case "queued":
      case "running":
        return { state: "pending" };
      case "succeeded":
        return { state: "done" };
      default:
        return {
          state: "failed",
          error: t.error?.message ? `${t.error.message}${t.error.code ? ` (${t.error.code})` : ""}` : `Task ${t.status}`,
        };
    }
  },

  async result(model, jobId, inputs) {
    const t = await getTask(jobId);
    const url = t.content?.video_url;
    if (t.status !== "succeeded" || !url) throw new Error(`BytePlus task not finished (status ${t.status})`);
    const v = inputs as VideoInputs;
    const table = model.capabilities.sizeTable ?? "seedance20";
    const ratio = t.ratio && t.ratio !== "adaptive" ? t.ratio : null;
    const dims = ratio ? videoDimensions(table, t.resolution ?? v.resolution ?? "720p", ratio) : null;
    return {
      // The video URL expires after 24 hours, so the worker copies it into our storage right away.
      outputs: [
        { url, contentType: "video/mp4", width: dims?.[0], height: dims?.[1], durationS: t.duration ?? v.duration },
      ],
      billedTokens: t.usage?.completion_tokens,
    };
  },
};

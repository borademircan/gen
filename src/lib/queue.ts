import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "@/lib/env";

export const QUEUE_NAME = "generations";

export type SubmitJob = { generationId: string };
export type PollJob = { generationId: string; attempt: number };

export function redisConnection() {
  // BullMQ requires maxRetriesPerRequest: null for blocking commands.
  return new IORedis(env().REDIS_URL, { maxRetriesPerRequest: null });
}

const g = globalThis as unknown as { __queue?: Queue };

export function getQueue(): Queue {
  if (!g.__queue) {
    g.__queue = new Queue(QUEUE_NAME, {
      connection: redisConnection(),
      defaultJobOptions: { removeOnComplete: 1000, removeOnFail: 1000 },
    });
  }
  return g.__queue;
}

export async function enqueueSubmit(generationId: string) {
  await getQueue().add("submit", { generationId } satisfies SubmitJob, {
    jobId: `submit-${generationId}`,
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
  });
}

export async function enqueuePoll(generationId: string, delayMs: number, attempt: number, tag = String(attempt)) {
  await getQueue().add("poll", { generationId, attempt } satisfies PollJob, {
    jobId: `poll-${generationId}-${tag}`,
    delay: delayMs,
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
  });
}

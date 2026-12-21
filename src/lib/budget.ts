import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Generation, Model } from "@/db/schema";

// Spend tracking. There are no spending limits: every paid call is recorded in the ledger
// (at the provider's list price, or BytePlus's billed tokens) and totals are shown, but nothing
// is ever blocked. Claude itself runs on your Claude plan, so it isn't in the ledger.

const { avatars, characters, designs, generations, spendLedger, studioProjects, threePages } = schema;
const IN_FLIGHT = ["queued", "running", "finalizing"] as const;

// "Today" and "this month" are in UTC.
export function startOfUtcDay(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
export function startOfUtcMonth(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

type Q = ReturnType<typeof db>;

async function ledgerSince(q: Q, since: Date): Promise<number> {
  const [row] = await q
    .select({ total: sql<string>`coalesce(sum(${spendLedger.amountMicros}), 0)` })
    .from(spendLedger)
    .where(gte(spendLedger.createdAt, since));
  return Number(row.total);
}

/** Estimated cost of jobs still running (not charged to the ledger yet). */
async function inFlight(q: Q): Promise<number> {
  const [row] = await q
    .select({ total: sql<string>`coalesce(sum(${generations.estCostMicros}), 0)` })
    .from(generations)
    .where(inArray(generations.status, [...IN_FLIGHT]));
  return Number(row.total);
}

export type SpendSummary = { todayMicros: number; monthMicros: number; runningMicros: number };

export async function spendSummary(q: Q = db()): Promise<SpendSummary> {
  const now = new Date();
  const [todayMicros, monthMicros, runningMicros] = await Promise.all([
    ledgerSince(q, startOfUtcDay(now)),
    ledgerSince(q, startOfUtcMonth(now)),
    inFlight(q),
  ]);
  return { todayMicros, monthMicros, runningMicros };
}

/**
 * For paid calls that aren't generations (e.g. a Claude script): runs the call, then records
 * what it actually cost in the spend ledger. There is no spending limit.
 */
export async function chargeDirect<T>(
  userId: string,
  _maxCostMicros: number,
  run: () => Promise<{ value: T; costMicros: number }>,
): Promise<T> {
  const { value, costMicros } = await run();
  await db().insert(spendLedger).values({ userId, amountMicros: costMicros, basis: "list-price" });
  return value;
}

// ---------- Dry runs (the assistant's quotes) ----------

export type QuotePart = { modelId: string; modelName: string; kind: Generation["kind"]; estCostMicros: number; /** Video jobs: the clip comes with sound. */ sound?: boolean };
const dryRun = new AsyncLocalStorage<QuotePart[]>();

/** True inside quoteDryRun: nothing is written or queued. */
export function isDryRun(): boolean {
  return dryRun.getStore() !== undefined;
}

/**
 * Runs a create function with every check it normally does, but records the jobs it would
 * start (model and estimate) instead of creating them. Throws the same errors a real run would.
 */
export async function quoteDryRun(fn: () => Promise<unknown>): Promise<QuotePart[]> {
  const parts: QuotePart[] = [];
  await dryRun.run(parts, fn);
  return parts;
}

// ---------- Private work ----------

const privateRun = new AsyncLocalStorage<boolean>();

/** Runs `fn` so that every job it creates starts private when `on` (a private board's runs). */
export function runPrivately<T>(on: boolean, fn: () => Promise<T>): Promise<T> {
  return on ? privateRun.run(true, fn) : fn();
}

/** True inside runPrivately. */
export const isPrivateRun = () => privateRun.getStore() === true;

// The inputs that name the item a job is made from.
const MADE_FROM = [
  ["designId", designs],
  ["studioProjectId", studioProjects],
  ["studioBridgeOf", studioProjects],
  ["studioVoiceOf", studioProjects],
  ["threePageId", threePages],
  ["characterId", characters],
  ["avatarId", avatars],
] as const;

/** Whether a job is made from something private, so its result starts private too instead of landing in the shared library. */
async function madeFromPrivate(inputs: Record<string, unknown>): Promise<boolean> {
  if (isPrivateRun()) return true;
  for (const [key, table] of MADE_FROM) {
    const id = inputs[key];
    if (typeof id !== "string" || !id) continue;
    const [row] = await db().select({ id: table.id }).from(table).where(and(eq(table.id, id), isNotNull(table.privateTo)));
    if (row) return true;
  }
  return false;
}

/**
 * Creates a generation row with its estimated cost. There is no spending limit: costs are
 * tracked (estimate now, actual in the ledger when it finishes) but never blocked.
 */
export async function reserveAndCreateGeneration(args: {
  userId: string;
  model: Model;
  kind: Generation["kind"];
  inputs: Record<string, unknown>;
  estCostMicros: number;
  parentId?: string;
}): Promise<Generation> {
  const parts = dryRun.getStore();
  if (parts) {
    parts.push({ modelId: args.model.id, modelName: args.model.name, kind: args.kind, estCostMicros: args.estCostMicros, sound: args.inputs.generateAudio === true });
    const now = new Date();
    return {
      id: randomUUID(),
      userId: args.userId,
      kind: args.kind,
      modelId: args.model.id,
      inputs: args.inputs,
      status: "queued",
      providerJobId: null,
      estCostMicros: args.estCostMicros,
      costMicros: null,
      error: null,
      parentId: args.parentId ?? null,
      privateTo: null,
      createdAt: now,
      startedAt: null,
      completedAt: null,
    };
  }
  const [gen] = await db()
    .insert(generations)
    .values({
      userId: args.userId,
      kind: args.kind,
      modelId: args.model.id,
      inputs: args.inputs,
      estCostMicros: args.estCostMicros,
      parentId: args.parentId,
      privateTo: (await madeFromPrivate(args.inputs)) ? args.userId : null,
    })
    .returning();
  return gen;
}

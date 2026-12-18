import "server-only";
import { and, asc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { InputError } from "@/lib/generations";
import { COMMAND, MAX_SKILL_STEPS, commandFrom, type SkillView } from "@/lib/skills-shared";

// Skills: step-by-step instructions you write once and start in the assistant with /command.

const { skills } = schema;
type Row = typeof skills.$inferSelect;

const view = (s: Row): SkillView => ({ id: s.id, name: s.name, command: s.command, description: s.description, steps: s.steps, updatedAt: s.updatedAt.toISOString() });

const fields = z.object({
  name: z.string().trim().min(1, "Give the skill a name").max(80, "Keep the name under 80 characters"),
  command: z.string().trim().regex(COMMAND, "The command is lower-case letters, digits and dashes, starting with a letter (up to 40)"),
  description: z.string().max(500, "Keep the description under 500 characters"),
  steps: z
    .array(
      z.object({
        text: z.string().trim().min(1, "A step is empty: write what to do, or remove it").max(4000, "Keep each step under 4,000 characters"),
        check: z.enum(["none", "ask", "review"]),
      }),
    )
    .max(MAX_SKILL_STEPS, `Up to ${MAX_SKILL_STEPS} steps`),
});

function check<T>(shape: z.ZodType<T>, body: unknown): T {
  const r = shape.safeParse(body);
  if (r.success) return r.data;
  const messages = [...new Set(r.error.issues.map((i) => i.message))].slice(0, 3);
  throw new InputError(messages.join("; ") || "Check the fields and try again");
}

async function own(user: User, id: unknown): Promise<Row> {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) throw new InputError("Skill not found");
  const [s] = await db().select().from(skills).where(and(eq(skills.id, parsed.data), eq(skills.userId, user.id)));
  if (!s) throw new InputError("Skill not found");
  return s;
}

async function commandFree(user: User, command: string, except?: string) {
  const [taken] = await db()
    .select({ id: skills.id })
    .from(skills)
    .where(and(eq(skills.userId, user.id), eq(skills.command, command), ...(except ? [ne(skills.id, except)] : [])));
  if (taken) throw new InputError(`You already have a skill called /${command}`);
}

export async function listSkills(user: User): Promise<SkillView[]> {
  return (await db().select().from(skills).where(eq(skills.userId, user.id)).orderBy(asc(skills.command))).map(view);
}

export async function getSkill(user: User, id: unknown): Promise<SkillView> {
  return view(await own(user, id));
}

export async function skillByCommand(user: User, command: string): Promise<SkillView | null> {
  const [s] = await db().select().from(skills).where(and(eq(skills.userId, user.id), eq(skills.command, command)));
  return s ? view(s) : null;
}

/** A new skill. The command comes from the name unless given; a taken one gets a number. */
export async function createSkill(user: User, body: unknown): Promise<SkillView> {
  const f = check(fields.partial().required({ name: true }), body);
  let command = f.command ?? commandFrom(f.name);
  if (f.command) await commandFree(user, command);
  else {
    const used = new Set((await listSkills(user)).map((s) => s.command));
    for (let n = 2; used.has(command); n++) command = `${commandFrom(f.name).slice(0, 36)}-${n}`;
  }
  const [s] = await db()
    .insert(skills)
    .values({ userId: user.id, name: f.name, command, description: f.description?.trim() ?? "", steps: f.steps ?? [] })
    .returning();
  return view(s);
}

export async function updateSkill(user: User, id: unknown, body: unknown): Promise<SkillView> {
  const s = await own(user, id);
  const f = check(fields.partial(), body);
  if (f.command && f.command !== s.command) await commandFree(user, f.command, s.id);
  const [row] = await db()
    .update(skills)
    .set({ ...f, ...(f.description !== undefined ? { description: f.description.trim() } : {}), updatedAt: new Date() })
    .where(eq(skills.id, s.id))
    .returning();
  return view(row);
}

export async function deleteSkill(user: User, id: unknown): Promise<void> {
  const s = await own(user, id);
  await db().delete(skills).where(eq(skills.id, s.id));
}

/**
 * What the assistant is told when a skill starts: its steps in order, with the checkpoints marked.
 * Stopping at a checkpoint is enforced by the skill_checkpoint tool (see agent.ts).
 */
export function skillBrief(s: SkillView, rest: string): string {
  const steps = s.steps.map((st, i) => {
    const n = i + 1;
    const mark =
      st.check === "ask"
        ? ` [CHECKPOINT: before doing this step, call skill_checkpoint with kind "ask", step ${n} and your question (with 2–6 options when the likely answers are known), then end your reply and wait]`
        : st.check === "review"
          ? ` [CHECKPOINT: after doing this step, open the page of what you made or changed (open_page), call skill_checkpoint with kind "review", step ${n} and a short summary of what you did, then end your reply and wait]`
          : "";
    return `${n}. ${st.text}${mark}`;
  });
  return [
    `[The person started the skill "${s.name}" (/${s.command}).${s.description ? ` What it's for: ${s.description}` : ""}`,
    "Follow its steps in order. At a CHECKPOINT, stop as marked: the person answers or approves in their next message, and you carry on from there. Anything that costs money is still quoted and approved as usual, whatever the steps say.",
    steps.length ? `Steps:\n${steps.join("\n")}` : "This skill has no steps yet: tell the person to add them on the Skills page.",
    rest ? `The person added: ${rest}]` : "]",
  ].join("\n");
}

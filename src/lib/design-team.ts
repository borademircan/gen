import "server-only";
import { z } from "zod";
import type { User } from "@/db/schema";
import { addUsage, noUsage, runClaude, type ClaudeUsage } from "@/lib/claude-cli";
import { createDesign, getDesign, saveDesign, type Design } from "@/lib/design";
import {
  buildDoc,
  designPlannerSystem,
  MAX_DESIGN_AGENTS,
  MAX_TEAM_PAGES,
  MIN_DESIGN_AGENTS,
  parseDesignPlan,
  parsePageZones,
  setDesignBuild,
  zoneLayers,
  zonePlannerSystem,
  zonePlanPrompt,
  zoneSystem,
  frameSystem,
  type DesignBuild,
  type ZonePlan,
} from "@/lib/design-agents";
import { DESIGN_SIZES, emptyDesign, MAX_SIDE } from "@/lib/design-doc";
import { InputError } from "@/lib/generations";
import { notify } from "@/lib/notifications";

// A design drawn live by a team of agents (see lib/design-agents.ts): the outline first, then page by
// page, every agent drawing one zone at once while the planner splits the next page. Runs in the app,
// in the background; the design is saved after every page, and its page shows the team at work.

const input = z.object({
  prompt: z.string().trim().min(1, "Describe the design").max(20_000, "Keep the description under 20,000 characters"),
  size: z.enum(["story", "portrait", "square", "landscape"]).optional(),
  width: z.number().int().min(16).max(MAX_SIDE).optional(),
  height: z.number().int().min(16).max(MAX_SIDE).optional(),
  pages: z.number().int().min(1).max(MAX_TEAM_PAGES).default(1),
  agents: z.number().int().min(MIN_DESIGN_AGENTS).max(MAX_DESIGN_AGENTS).default(4),
  quality: z.enum(["fast", "best"]).optional(),
});

/** Starts a team of agents drawing a new design; returns the (still empty) design at once. */
export async function buildDesignWithAgents(user: User, raw: unknown): Promise<Design> {
  const parsed = input.safeParse(raw ?? {});
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const t = parsed.data;
  const preset = DESIGN_SIZES[t.size ?? "portrait"];
  const width = t.width && t.height ? t.width : preset.width;
  const height = t.width && t.height ? t.height : preset.height;
  const design = await createDesign(user, { name: "Agents designing…", doc: emptyDesign(width, height) });
  const b: DesignBuild = { phase: "planning", name: "", width, height, agents: t.agents, startedAt: Date.now(), brief: t.prompt.slice(0, 4000), planText: "", pages: [] };
  setDesignBuild(design.id, b);
  void run(user, design.id, b, t);
  return design;
}

async function run(user: User, id: string, b: DesignBuild, t: z.infer<typeof input>) {
  const link = `/designs/${id}`;
  b.usage = noUsage();
  const tally = (u: ClaudeUsage) => {
    b.usage = addUsage(b.usage ?? noUsage(), u);
  };
  try {
    const planned = await runClaude({
      prompt: t.prompt,
      systemPrompt: designPlannerSystem(t.agents, b.width, b.height, t.pages),
      maxTurns: 1,
      effort: "low",
      thinking: false,
      quality: t.quality,
      onUsage: tally,
      onTextDelta: (s) => {
        if ((b.planText?.length ?? 0) < 40_000) b.planText = (b.planText ?? "") + s;
      },
    });
    const plan = parseDesignPlan(planned.text, t.agents, b.width, b.height, t.pages);
    Object.assign(b, {
      name: plan.name,
      background: plan.background ?? "#ffffff",
      phase: "building",
      planText: undefined,
      pages: plan.pages.map((p) => ({ id: p.id, name: p.name, brief: p.brief, background: p.background, status: "waiting", zones: [] })),
    } satisfies Partial<DesignBuild>);
    const save = () => saveDesign(user, id, { name: plan.name, doc: buildDoc(b, plan.background ?? "#ffffff") });
    await save();

    // The frame every page shares, drawn once by its own agent while the others draw the pages.
    const frameDone = plan.frame
      ? (async () => {
          b.frameStatus = "writing";
          let text = "";
          const box = { x: 0, y: 0, w: b.width, h: b.height };
          try {
            const r = await runClaude({
              prompt: "Draw the frame now.",
              systemPrompt: frameSystem(plan),
              maxTurns: 1,
              effort: "low",
              thinking: false,
              quality: t.quality,
              onUsage: tally,
              onTextDelta: (s) => {
                text += s;
                if (s.includes("\n")) b.frame = zoneLayers(text, "frame", false, box);
              },
            });
            b.frame = zoneLayers(r.text || text, "frame", true, box).slice(0, 30);
            b.frameStatus = "done";
          } catch (e) {
            b.frame = zoneLayers(text, "frame", true, box).slice(0, 30);
            b.frameStatus = b.frame.length ? "done" : "failed";
            console.error(`[design-team] the frame agent failed on ${id}:`, e instanceof Error ? e.message : e);
          }
        })()
      : Promise.resolve();

    const asZones = (zones: ZonePlan[]) => zones.map((zn, j) => ({ ...zn, agent: j + 1, status: "waiting" as const, layers: [] }));
    // The planner splits a page into zones (while the team draws the page before it).
    const planPage = async (i: number) => {
      const page = b.pages[i];
      if (!plan.pages[i].zones.length) {
        page.planning = true;
        try {
          const r = await runClaude({ prompt: zonePlanPrompt(plan.pages[i], i), systemPrompt: zonePlannerSystem(plan, t.agents), maxTurns: 1, effort: "low", thinking: false, quality: t.quality, onUsage: tally });
          plan.pages[i].zones = parsePageZones(r.text, t.agents, plan, plan.pages[i]);
        } catch (e) {
          console.error(`[design-team] the planner couldn't split page ${i + 1} of ${id}:`, e instanceof Error ? e.message : e);
          plan.pages[i].zones = parsePageZones("", t.agents, plan, plan.pages[i]);
        }
        page.planning = false;
      }
      page.zones = asZones(plan.pages[i].zones);
    };

    // Every page is split ahead of the team (two at a time).
    let splitting = 0;
    const turns: (() => void)[] = [];
    const split = b.pages.map(async (_, i) => {
      while (splitting >= 2) await new Promise<void>((r) => turns.push(r));
      splitting++;
      try {
        await planPage(i);
      } finally {
        splitting--;
        turns.shift()?.();
      }
    });
    const draw = async (i: number, zn: (typeof b.pages)[number]["zones"][number]) => {
      const key = `p${i + 1}-${zn.id}`;
      let text = "";
      zn.status = "writing";
      try {
        const r = await runClaude({
          prompt: `Draw your zone now (${zn.id}).`,
          // What's drawn so far: the page before (its style), and the other zones on this page.
          systemPrompt: zoneSystem(plan, plan.pages[i], i, zn, {
            ...(i > 0 ? { before: { page: i - 1, layers: b.pages[i - 1].zones.flatMap((x) => x.layers) } } : {}),
            around: b.pages[i].zones.filter((x) => x !== zn).map((x) => ({ zone: x.id, layers: x.layers })),
          }),
          maxTurns: 1,
          effort: "low",
          thinking: false,
          quality: t.quality,
          onUsage: tally,
          onTextDelta: (s) => {
            text += s;
            // Each finished line is a layer: it goes on the canvas right away.
            if (s.includes("\n")) zn.layers = zoneLayers(text, key, false, zn);
          },
        });
        zn.layers = zoneLayers(r.text || text, key, true, zn);
        zn.status = zn.layers.length ? "done" : "failed";
      } catch (e) {
        zn.layers = zoneLayers(text, key, true, zn);
        zn.status = zn.layers.length ? "done" : "failed";
        console.error(`[design-team] agent ${zn.agent} (${key}) failed on ${id}:`, e instanceof Error ? e.message : e);
      }
    };
    // One page at a time: the whole team draws the page that's open, each agent one zone at once, and
    // moves on together when it's finished (the next pages are already split, so there's no wait).
    for (const [i, page] of b.pages.entries()) {
      await split[i];
      page.status = "writing";
      await Promise.all(
        page.zones.map((zn, k) => {
          zn.agent = k + 1;
          return draw(i, zn);
        }),
      );
      page.status = page.zones.some((z) => z.status === "done") ? "done" : "failed";
      await save();
    }
    await frameDone;
    await save();
    if (!b.pages.some((p) => p.status === "done")) throw new Error("The agents couldn't draw any of the pages. Try again.");
    b.phase = "done";
    setDesignBuild(id, b);
    await notify(user.id, { kind: "page", tone: "success", title: "Design ready", body: plan.name, link, key: `design:${id}` });
  } catch (e) {
    b.phase = "failed";
    b.error = e instanceof Error ? e.message : String(e);
    setDesignBuild(id, b);
    // Deleted while the team worked: nothing to tell.
    if (!(await getDesign(user, id).catch(() => null))) return;
    console.error(`[design-team] design ${id} failed:`, b.error);
    await notify(user.id, { kind: "page", tone: "error", title: "Design failed", body: b.error.slice(0, 300), link, key: `design:${id}` });
  }
}

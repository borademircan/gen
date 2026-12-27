import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { User } from "@/db/schema";
import { runClaude } from "@/lib/claude-cli";
import { importEffect, searchEffects } from "@/lib/effects";
import { InputError } from "@/lib/generations";
import { notify } from "@/lib/notifications";
import { importStock, searchStock, type StockItem } from "@/lib/stock";
import { createStudioProject, getStudioProject, saveStudioProject, type StudioProject } from "@/lib/studio";
import {
  directorSystem,
  MAX_VIDEO_AGENTS,
  MIN_VIDEO_AGENTS,
  note,
  orientationOf,
  parseVideoPlan,
  pickCandidate,
  setVideoBuild,
  VIDEO_LENGTHS,
  type BuildShot,
  type VideoBuild,
  type VideoPlan,
} from "@/lib/studio-agents";
import { writeOverlay } from "@/lib/studio-overlay";
import { outputSize, RATIOS, sceneStarts, type Overlay, type Scene, type Sound, type Timeline } from "@/lib/studio-timeline";

// A Studio video edited live by a team of agents (see lib/studio-agents.ts). Runs in the app, in the
// background; the project is saved when the shots are in and again at the end, and its page shows
// the team at work until then.

const input = z.object({
  prompt: z.string().trim().min(1, "Describe the video").max(20_000, "Keep the description under 20,000 characters"),
  ratio: z.enum(RATIOS).default("9:16"),
  seconds: z.number().int().refine((s) => (VIDEO_LENGTHS as readonly number[]).includes(s), "Length: 15, 30, 45 or 60 seconds").default(30),
  agents: z.number().int().min(MIN_VIDEO_AGENTS).max(MAX_VIDEO_AGENTS).default(4),
  quality: z.enum(["fast", "best"]).optional(),
});

const id = () => randomUUID().slice(0, 13);

/** Starts a team of agents editing a new Studio video; returns the (still empty) project at once. */
export async function buildStudioWithAgents(user: User, raw: unknown): Promise<StudioProject> {
  const parsed = input.safeParse(raw ?? {});
  if (!parsed.success) throw new InputError(parsed.error.issues[0]?.message ?? "Invalid input");
  const t = parsed.data;
  const project = await createStudioProject(user, "Agents editing…");
  const b: VideoBuild = {
    phase: "planning",
    name: "",
    ratio: t.ratio,
    agents: t.agents,
    shotAgents: Math.max(1, t.agents - 2),
    startedAt: Date.now(),
    brief: t.prompt.slice(0, 4000),
    planText: "",
    shots: [],
    titles: [],
    sounds: [],
    log: [],
  };
  setVideoBuild(project.id, b);
  void run(user, project.id, b, t);
  return project;
}

/** The project's timeline from what the team has made so far (scenes without footage are left out). */
function timelineOf(b: VideoBuild, overlays: Overlay[], sounds: Sound[]): Timeline {
  const scenes: Scene[] = b.shots.flatMap((s, i): Scene[] => {
    const name = (s.text || s.beat || `Scene ${i + 1}`).slice(0, 80);
    const prompt = s.beat.slice(0, 2000);
    if (s.assetId && s.kind === "video") return [{ id: `scene-${i + 1}`, type: "video", name, prompt, d: s.d, assetId: s.assetId, inS: 0 }];
    if (s.assetId) return [{ id: `scene-${i + 1}`, type: "image", name, prompt, d: s.d, assetId: s.assetId, effect: s.effect ?? "Ken Burns" }];
    return [];
  });
  const transitions = scenes.slice(1).map(() => ({ name: b.transition ?? "Crossfade", d: b.transition === "Cut" ? 0 : 0.5 }));
  return { ratio: b.ratio, resolution: "1080p", scenes, transitions, sounds, tracks: [], overlays };
}

async function run(user: User, projectId: string, b: VideoBuild, t: z.infer<typeof input>) {
  const link = `/studio/${projectId}`;
  try {
    const planned = await runClaude({
      prompt: t.prompt,
      systemPrompt: directorSystem(t.ratio, t.seconds),
      maxTurns: 1,
      effort: "low",
      thinking: false,
      quality: t.quality,
      onTextDelta: (s) => {
        if ((b.planText?.length ?? 0) < 40_000) b.planText = (b.planText ?? "") + s;
      },
    });
    const plan: VideoPlan = parseVideoPlan(planned.text);
    Object.assign(b, {
      name: plan.name,
      transition: plan.transition,
      phase: "building",
      planText: undefined,
      shots: plan.scenes.map((s) => ({ ...s, status: "waiting" as const })),
      titles: plan.scenes.flatMap((s, i) => (s.text ? [{ scene: i, text: s.text, status: "waiting" as const }] : [])),
      sounds: plan.scenes.flatMap((s, i) => (s.sound ? [{ scene: i, query: s.sound, status: "waiting" as const }] : [])),
    } satisfies Partial<VideoBuild>);
    note(b, `The director planned ${plan.scenes.length} scenes`);
    await saveStudioProject(user, projectId, { name: plan.name, timeline: timelineOf(b, [], []) });

    // Where each scene starts, from the planned lengths (the same whether its footage comes or not).
    const starts = sceneStarts({ scenes: b.shots.map((s) => ({ d: s.d })) as Scene[], transitions: b.shots.slice(1).map(() => ({ name: plan.transition, d: plan.transition === "Cut" ? 0 : 0.5 })) });
    const [width, height] = outputSize({ ratio: b.ratio, resolution: "1080p" });

    // The titles, a queue the titles agent works through, and the shot agents join once their scenes are done.
    const overlays: Overlay[] = [];
    let nextTitle = 0;
    const writeTitles = async (who: string, agent?: number) => {
      for (let k = nextTitle++; k < b.titles.length; k = nextTitle++) {
        const title = b.titles[k];
        const s = b.shots[title.scene];
        title.status = "working";
        title.agent = agent;
        note(b, `${who}: writing the title “${title.text.slice(0, 40)}”`);
        try {
          const html = await writeOverlay({
            prompt: `On-screen text for scene ${title.scene + 1} of a video (${s.beat}): "${title.text}". The look every title in this video follows: ${plan.look}`,
            width,
            height,
            seconds: s.d,
            quick: true,
          });
          overlays.push({ id: id(), name: title.text.slice(0, 80), prompt: title.text, html, start: Math.round(starts[title.scene] * 100) / 100, d: s.d });
          title.status = "done";
        } catch (e) {
          title.status = "failed";
          console.error(`[studio-team] the titles agent failed on scene ${title.scene + 1} of ${projectId}:`, e instanceof Error ? e.message : e);
        }
      }
    };
    // Shot agents: each takes the next scene nobody has, until none are left; then they help with the titles.
    let next = 0;
    const shotAgent = async (agent: number) => {
      for (let i = next++; i < b.shots.length; i = next++) await shoot(user, b, b.shots[i], i, agent);
      await writeTitles(`Agent ${agent}`, agent);
    };
    const sounds: Sound[] = [];
    const soundAgent = async () => {
      for (const snd of b.sounds) {
        snd.status = "working";
        note(b, `Sound agent: looking for “${snd.query}”`);
        try {
          const found = (await searchEffects({ q: snd.query })).items.filter((x) => x.durationS <= 8);
          const pick = found[0];
          if (!pick) throw new Error("no sound found");
          const item = await importEffect(user, pick.id);
          sounds.push({ id: id(), kind: "effect", name: pick.title.slice(0, 80), assetId: item.id, start: Math.max(0, Math.round((starts[snd.scene] - 0.1) * 100) / 100), inS: 0, d: Math.min(pick.durationS, 6), volume: 0.6, fadeIn: 0, fadeOut: 0.3 });
          snd.label = pick.title;
          snd.status = "done";
        } catch (e) {
          snd.status = "failed";
          console.error(`[studio-team] the sound agent couldn't find “${snd.query}” for ${projectId}:`, e instanceof Error ? e.message : e);
        }
      }
    };

    await Promise.all([...Array.from({ length: b.shotAgents }, (_, k) => shotAgent(k + 1)), writeTitles("Titles agent"), soundAgent()]);
    if (!b.shots.some((s) => s.assetId)) throw new Error("The shot agents couldn't find footage for any scene. Try other words in the brief.");
    await saveStudioProject(user, projectId, { name: plan.name, timeline: timelineOf(b, overlays, sounds) });
    note(b, "The team finished the edit");
    b.phase = "done";
    setVideoBuild(projectId, b);
    await notify(user.id, { kind: "page", tone: "success", title: "Video edit ready", body: plan.name, link, key: `studio:${projectId}` });
  } catch (e) {
    b.phase = "failed";
    b.error = e instanceof Error ? e.message : String(e);
    setVideoBuild(projectId, b);
    if (!(await getStudioProject(user, projectId).catch(() => null))) return;
    console.error(`[studio-team] video ${projectId} failed:`, b.error);
    await notify(user.id, { kind: "page", tone: "error", title: "Video edit failed", body: b.error.slice(0, 300), link, key: `studio:${projectId}` });
  }
}

/** One shot agent on one scene: search the stock library, pick the clip that fits, bring it in. */
async function shoot(user: User, b: VideoBuild, s: BuildShot, i: number, agent: number) {
  s.agent = agent;
  s.status = "working";
  const orientation = orientationOf(b.ratio);
  const kinds: ("video" | "photo")[] = s.footage === "photo" ? ["photo", "video"] : ["video", "photo"];
  try {
    for (const kind of kinds) {
      s.step = `searching ${kind}s: “${s.query}”`;
      note(b, `Agent ${agent}: searching ${kind}s for scene ${i + 1}: “${s.query}”`);
      const found: StockItem[] = (await searchStock({ kind, q: s.query, orientation })).items;
      const pick = pickCandidate(found.slice(0, 12), s, b.ratio);
      if (!pick) continue;
      s.thumb = pick.thumb;
      s.label = pick.alt;
      s.step = "bringing it in";
      note(b, `Agent ${agent}: picked “${pick.alt.slice(0, 50)}” for scene ${i + 1}`);
      const item = await importStock(user, { kind, id: pick.id });
      s.assetId = item.id;
      s.kind = item.type;
      if (item.type === "image" && !s.effect) s.effect = "Ken Burns";
      s.status = "done";
      s.step = undefined;
      return;
    }
    throw new Error("nothing found");
  } catch (e) {
    s.status = "failed";
    s.step = undefined;
    note(b, `Agent ${agent}: no footage for scene ${i + 1}`);
    console.error(`[studio-team] agent ${agent} couldn't fill scene ${i + 1}:`, e instanceof Error ? e.message : e);
  }
}

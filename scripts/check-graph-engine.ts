// End-to-end check of the node-graph engine (Phase 6, milestone 1) with the free mock models.
// Needs a worker running with mocks on, and this script with mocks on too:
//   ENABLE_MOCK_PROVIDER=1 pnpm worker        (in one terminal)
//   ENABLE_MOCK_PROVIDER=1 pnpm check:graph   (in another)
// Every board is quoted first and refused unless every job is on a mock model, so this never
// spends money. Everything it creates is deleted at the end.
import "dotenv/config";
import { eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../src/db";
import { quoteDryRun } from "../src/lib/budget";
import { createImageGeneration, createVideoGeneration, listModels } from "../src/lib/generations";
import { quoteGraph, runGraph, validateGraph } from "../src/lib/graph";
import { enqueueReady } from "../src/lib/waits";
import { getApp, listApps, runApp } from "../src/lib/apps";
import { createSession, runTool } from "../src/lib/agent";
import { createCanvas, deleteCanvas, saveCanvas, saveCanvasAsApp } from "../src/lib/canvases";

const { generations, assets, spendLedger } = schema;
let failures = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const throws = (fn: () => unknown) => {
  try {
    fn();
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};

const made = new Set<string>(); // every generation this script creates, for cleanup
async function track(runId: string) {
  const rows = await db().select({ id: generations.id }).from(generations).where(sql`${generations.inputs}->>'graphRunId' = ${runId}`);
  for (const r of rows) made.add(r.id);
  return rows.map((r) => r.id);
}
async function settle(ids: string[], seconds = 180) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const rows = await db().select().from(generations).where(inArray(generations.id, ids));
    if (rows.every((g) => g.status === "succeeded" || g.status === "failed") || Date.now() > deadline) return rows;
    await new Promise((r) => setTimeout(r, 1500));
  }
}
const byNode = (rows: (typeof generations.$inferSelect)[], nodeId: string) =>
  rows.find((g) => g.inputs.graphNodeId === nodeId && !String(g.inputs.prompt ?? "").startsWith("Opening frame"));
async function outputsOf(id: string) {
  return (await db().select({ id: assets.id }).from(assets).where(eq(assets.generationId, id)).orderBy(assets.storageKey)).map((a) => a.id);
}
/** Quote, refuse anything that isn't a mock model, then run. */
async function safeRun(user: typeof schema.users.$inferSelect, graph: unknown) {
  const q = await quoteGraph(user, graph);
  const real = q.parts.filter((p) => !p.modelId.startsWith("mock-"));
  if (real.length) throw new Error(`Refusing to run: real models in the quote (${real.map((p) => p.modelId).join(", ")})`);
  const r = await runGraph(user, graph);
  const ids = await track(r.runId);
  return { quote: q, run: r, ids };
}

async function main() {
  if (process.env.ENABLE_MOCK_PROVIDER !== "1") throw new Error("Run with ENABLE_MOCK_PROVIDER=1 (and a worker with mocks on)");
  const [user] = await db().select().from(schema.users).limit(1);
  const tag = Date.now().toString(36); // keeps prompts unique per run, so earlier runs aren't reused
  try {
    // 1. Validation: bad boards are refused before anything is created.
    const img = (id: string, prompt: string) => ({ id, type: "image", data: { modelId: "mock-image", prompt, imageSize: "square_hd" } });
    const edit = (id: string, prompt: string) => ({ id, type: "image", data: { modelId: "mock-image-ref", prompt, aspectRatio: "1:1" } });
    const vid = (id: string, prompt: string) => ({ id, type: "video", data: { modelId: "mock-video", prompt, duration: 3, resolution: "480p", ratio: "16:9" } });
    ok("a loop is refused", /loop/.test(throws(() => validateGraph({ nodes: [edit("a", "x"), edit("b", "y")], edges: [{ source: "a", target: "b", targetHandle: "images" }, { source: "b", target: "a", targetHandle: "images" }] }))));
    ok("a video can't feed an image input", /Can't connect a video/.test(throws(() => validateGraph({ nodes: [vid("v", "x"), edit("e", "y")], edges: [{ source: "v", target: "e", targetHandle: "images" }] }))));
    ok("an input that doesn't exist is refused", /no "nope" input/.test(throws(() => validateGraph({ nodes: [img("a", "x"), edit("e", "y")], edges: [{ source: "a", target: "e", targetHandle: "nope" }] }))));
    const five = ["a", "b", "c", "d", "f"].map((id) => img(id, `x ${id}`));
    ok("more than 4 images into one input is refused", /at most 4/.test(throws(() => validateGraph({ nodes: [...five, edit("e", "y")], edges: five.map((n) => ({ source: n.id, target: "e", targetHandle: "images" })) }))));

    // 2. Fan-out, fan-in and a chain: a → (b, c) → d → video, with a text node feeding the video.
    const board = {
      nodes: [
        img("a", `a red fox in the snow ${tag}`),
        edit("b", "make it winter"),
        edit("c", "make it night"),
        edit("d", "combine both"),
        vid("v", "the fox runs"),
        { id: "t", type: "text", data: { text: "cinematic" } },
      ],
      edges: [
        { source: "a", target: "b", targetHandle: "images" },
        { source: "a", target: "c", targetHandle: "images" },
        { source: "b", target: "d", targetHandle: "images" },
        { source: "c", target: "d", targetHandle: "images" },
        { source: "d", target: "v", targetHandle: "start" },
        { source: "t", target: "v", targetHandle: "prompt" },
      ],
    };
    const before = Number((await db().select({ n: sql<string>`count(*)` }).from(generations))[0].n);
    const q1 = await quoteGraph(user, board);
    const after = Number((await db().select({ n: sql<string>`count(*)` }).from(generations))[0].n);
    ok("quote lists 5 jobs and creates nothing", q1.parts.length === 5 && before === after, `${q1.parts.length} jobs, $${(q1.totalMicros / 1e6).toFixed(3)}`);
    const r1 = await safeRun(user, board);
    const rows1 = await settle(r1.ids);
    ok("all 5 jobs succeed", rows1.length === 5 && rows1.every((g) => g.status === "succeeded"), rows1.map((g) => `${g.inputs.graphNodeId}:${g.status}`).join(" "));
    const [a, b, c, d, v] = ["a", "b", "c", "d", "v"].map((n) => byNode(rows1, n)!);
    const [aOut] = await outputsOf(a.id);
    ok("fan-out: b and c both edit a's image", (b.inputs.inputImageAssetIds as string[])[0] === aOut && (c.inputs.inputImageAssetIds as string[])[0] === aOut);
    const [bOut] = await outputsOf(b.id);
    const [cOut] = await outputsOf(c.id);
    ok("fan-in: d got b's and c's images, in order", JSON.stringify(d.inputs.inputImageAssetIds) === JSON.stringify([bOut, cOut]));
    ok("fan-in: d started only after b and c finished", Boolean(d.startedAt && b.completedAt && c.completedAt && d.startedAt >= b.completedAt && d.startedAt >= c.completedAt));
    const [dOut] = await outputsOf(d.id);
    ok("chain: the video starts from d's image", v.inputs.startAssetId === dOut);
    ok("text node feeds the video prompt", String(v.inputs.prompt).includes("the fox runs") && String(v.inputs.prompt).includes("cinematic"));

    // 3. Reuse: the same board again costs nothing; changing the video re-runs only the video.
    const q2 = await quoteGraph(user, board);
    ok("unchanged board: quote is empty, all 5 reused", q2.parts.length === 0 && q2.reusedNodeIds.length === 5);
    const changed = { ...board, nodes: board.nodes.map((n) => (n.id === "v" ? vid("v", "the fox jumps") : n)) };
    const q3 = await quoteGraph(user, changed);
    ok("changed video prompt: only the video is quoted", q3.parts.length === 1 && q3.parts[0].kind === "video" && q3.reusedNodeIds.length === 4);
    const r3 = await safeRun(user, changed);
    const rows3 = await settle(r3.ids);
    ok("…and only the video runs, from d's existing image", rows3.length === 1 && rows3[0].status === "succeeded" && rows3[0].inputs.startAssetId === dOut);

    // 4. A failure halfway: everything after it fails, never starts and is never charged.
    const failing = {
      nodes: [img("a", `this should fail ${tag}`), edit("b", "edit it"), vid("v", "animate it")],
      edges: [
        { source: "a", target: "b", targetHandle: "images" },
        { source: "b", target: "v", targetHandle: "start" },
      ],
    };
    const r4 = await safeRun(user, failing);
    const rows4 = await settle(r4.ids);
    const [fa, fb, fv] = ["a", "b", "v"].map((n) => byNode(rows4, n)!);
    ok("the failing node fails", fa.status === "failed", fa.error ?? "");
    ok("downstream jobs fail with a clear reason", fb.status === "failed" && fv.status === "failed" && /node "a"/.test(fb.error ?? ""), `${fb.error} | ${fv.error}`);
    ok("downstream jobs never started", !fb.startedAt && !fv.startedAt);
    const charged = await db().select().from(spendLedger).where(inArray(spendLedger.generationId, [fb.id, fv.id]));
    ok("downstream jobs were not charged", charged.length === 0 && fb.costMicros === null && fv.costMicros === null);

    // 5. Existing chains on the new waits: character video (keyframe → video) and talking clip (voice → clip).
    const demo = (await db().select().from(schema.characters).where(eq(schema.characters.name, "Demo (test patterns)")))[0];
    const tts = (await listModels("tts")).find((m) => m.id === "mock-tts");
    const chains = {
      nodes: [
        { id: "ch", type: "character", data: { characterId: demo.id } },
        vid("cv", `waves at the camera ${tag}`),
        img("face", `a friendly cartoon robot face ${tag}`),
        { id: "talk", type: "talk", data: { talkModelId: "mock-talk", script: "Hello there, this is a test.", voiceModelId: "mock-tts", voice: tts!.capabilities.voices![0].id } },
      ],
      edges: [
        { source: "ch", target: "cv", targetHandle: "character" },
        { source: "face", target: "talk", targetHandle: "face" },
      ],
    };
    const r5 = await safeRun(user, chains);
    const rows5 = await settle(r5.ids);
    const kf = rows5.find((g) => g.inputs.graphNodeId === "cv" && g.kind === "image");
    const cv = rows5.find((g) => g.inputs.graphNodeId === "cv" && g.kind === "video");
    ok("character video: keyframe then video, both succeed", kf?.status === "succeeded" && cv?.status === "succeeded" && cv.inputs.startAssetId === (await outputsOf(kf.id))[0]);
    const speech = rows5.find((g) => g.kind === "tts");
    const clip = rows5.find((g) => g.kind === "lipsync");
    const faceGen = rows5.find((g) => g.inputs.graphNodeId === "face");
    ok(
      "talking clip: waits for its face and its voice, then succeeds",
      clip?.status === "succeeded" && clip.inputs.audioAssetId === (await outputsOf(speech!.id))[0] && clip.inputs.imageAssetId === (await outputsOf(faceGen!.id))[0],
    );

    // 6. A node that fails its checks cancels the run before anything starts.
    const broken = { nodes: [img("a", `fine ${tag}`), { id: "b", type: "image", data: { modelId: "no-such-model", prompt: "x" } }], edges: [] };
    const err = await runGraph(user, broken).then(() => "", (e: Error) => e.message);
    const cancelled = await db().select().from(generations).where(sql`${generations.inputs}->>'graphNodeId' = 'a' and ${generations.inputs}->>'prompt' = ${`fine ${tag}`}`);
    for (const g of cancelled) made.add(g.id);
    ok("a bad node cancels the whole run", /Node "b"/.test(err) && cancelled.length === 1 && cancelled[0].status === "failed" && /Cancelled/.test(cancelled[0].error ?? ""), err);

    // 7. One-click apps' chaining (video waitFor an image) still works on the new waits.
    const appImg = await createImageGeneration(user, { modelId: "mock-image", prompt: `app step ${tag}`, numImages: 1, imageSize: "square_hd" }, { enqueue: false });
    const appVid = await createVideoGeneration(user, { modelId: "mock-video", prompt: "app video", duration: 3, resolution: "480p", ratio: "16:9" }, { enqueue: false, waitFor: appImg.id });
    made.add(appImg.id);
    made.add(appVid.id);
    await enqueueReady([appImg.id, appVid.id]);
    const rows7 = await settle([appImg.id, appVid.id]);
    ok("app chain: image then video", rows7.every((g) => g.status === "succeeded"), rows7.map((g) => g.status).join(" "));

    // 8. Quotes stay side-effect free even for chained boards.
    const parts = await quoteDryRun(() => runGraph(user, board));
    ok("a dry run of a reused board creates nothing", parts.length === 0);

    // 9. Apps on the graph engine (milestone 3).
    const builtIns = await listApps();
    ok("all built-in apps load as graphs", builtIns.length >= 8 && builtIns.every((a) => a.graph.nodes.length > 0), `${builtIns.length} apps`);
    const [photo] = await outputsOf(a.id); // a PNG made by the mock image model earlier
    const promoQuote = await quoteDryRun(() => runApp(user, "promo-video", { product: photo, vibe: "slow, elegant orbit around the product with soft light" }));
    ok("promo-video app: dry-run quote is an image then a video, nothing created", promoQuote.length === 2 && promoQuote[0].kind === "image" && promoQuote[1].kind === "video", promoQuote.map((p) => p.modelName).join(" → "));

    // Templates: a board from an app, and the presets.
    const fromApp = await createCanvas(user, { template: "app:promo-video" });
    const g = fromApp.graph as { nodes: { id: string; type: string; data: Record<string, unknown> }[]; edges: unknown[] };
    ok(
      "board from an app: its image input is an 'Ask when run' node, placeholders filled",
      g.nodes.length === 3 && g.nodes.some((n) => n.type === "image-asset" && n.data.ask === true) && !JSON.stringify(g.nodes).includes("{{"),
    );
    const presets = await Promise.all(["preset:character-video", "preset:talking-photo"].map((t) => createCanvas(user, { template: t })));
    ok("preset templates create boards", presets.every((c) => (c.graph as { nodes: unknown[] }).nodes.length === 2));
    const badTemplate = await createCanvas(user, { template: "app:nope" }).then(() => "", (e: Error) => e.message);
    ok("an unknown template is refused", /doesn't exist/.test(badTemplate));

    // Save a board as an app, then run the app (mock models).
    const appCanvas = await createCanvas(user, { name: `check app ${tag}` });
    const appBoard = {
      nodes: [
        { id: "photo", type: "image-asset", position: { x: 0, y: 0 }, data: { assetId: "", ask: true, label: "Your photo" } },
        { id: "style", type: "text", position: { x: 0, y: 300 }, data: { text: "watercolour", ask: true, label: "Style" } },
        { id: "edit", type: "image", position: { x: 380, y: 0 }, data: { modelId: "mock-image-ref", prompt: `restyle it ${tag}`, aspectRatio: "1:1", numImages: 1 } },
        { id: "anim", type: "video", position: { x: 760, y: 0 }, data: { modelId: "mock-video", prompt: "gentle motion", duration: 3, resolution: "480p", ratio: "16:9", generateAudio: false } },
      ],
      edges: [
        { id: "e1", source: "photo", sourceHandle: "image", target: "edit", targetHandle: "images" },
        { id: "e2", source: "style", sourceHandle: "text", target: "edit", targetHandle: "prompt" },
        { id: "e3", source: "edit", sourceHandle: "image", target: "anim", targetHandle: "start" },
      ],
    };
    await saveCanvas(user, appCanvas.id, { graph: appBoard });
    const slug = await saveCanvasAsApp(user, appCanvas.id, { name: `Check app ${tag}`, description: "test" });
    const app = await getApp(slug);
    ok("board saved as an app with 2 fields (image + text)", app?.inputs.length === 2 && app.inputs[0].type === "image" && app.inputs[1].type === "text", slug);
    const slug2 = await saveCanvasAsApp(user, appCanvas.id, { name: `Check app ${tag} v2`, description: "test" });
    ok("saving the same board again updates the same app", slug2 === slug && (await getApp(slug))?.name === `Check app ${tag} v2`);

    const run1 = await runApp(user, slug, { [app!.inputs[0].id]: photo, [app!.inputs[1].id]: "oil painting" });
    for (const v of run1.generations) made.add(v.id);
    const ids1 = (await db().select({ id: generations.id }).from(generations).where(sql`${generations.inputs}->>'appRunId' = ${run1.runId}`)).map((r) => r.id);
    ids1.forEach((x) => made.add(x));
    const rows9 = await settle(ids1);
    const edit9 = rows9.find((r) => r.kind === "image");
    ok("the app runs: edit then video, both succeed", rows9.length === 2 && rows9.every((r) => r.status === "succeeded"), rows9.map((r) => `${r.kind}:${r.status}`).join(" "));
    ok("the app's fields reached the board (photo in, text in the prompt)", (edit9?.inputs.inputImageAssetIds as string[])?.[0] === photo && String(edit9?.inputs.prompt).includes("oil painting"));
    const run2 = await runApp(user, slug, { [app!.inputs[0].id]: photo, [app!.inputs[1].id]: "oil painting" });
    const ids2 = (await db().select({ id: generations.id }).from(generations).where(sql`${generations.inputs}->>'appRunId' = ${run2.runId}`)).map((r) => r.id);
    ids2.forEach((x) => made.add(x));
    ok("running the app again makes new results (no reuse)", ids2.length === 2 && ids2.every((x) => !ids1.includes(x)));
    await settle(ids2);

    const bad = await createCanvas(user, { name: "bad" });
    await saveCanvas(user, bad.id, { graph: { nodes: [{ id: "p", type: "image-asset", position: { x: 0, y: 0 }, data: { assetId: "" } }, appBoard.nodes[2]], edges: [{ id: "e", source: "p", sourceHandle: "image", target: "edit", targetHandle: "images" }] } });
    const badSave = await saveCanvasAsApp(user, bad.id, { name: "Bad" }).then(() => "", (e: Error) => e.message);
    ok("an Image node with no picture and no 'Ask when run' is refused", /no picture/.test(badSave), badSave);

    for (const c of [fromApp, ...presets, appCanvas, bad]) await deleteCanvas(user, c.id);

    // 10. The assistant's board tools (milestone 4), called directly (no Claude).
    const chat = await createSession(user);
    const ctx = { user, sessionId: chat.id };
    const goodNodes = [
      { id: "fox", type: "image", data: { modelId: "mock-image", prompt: `a red fox ${tag}`, numImages: 1, imageSize: "square_hd" } },
      { id: "move", type: "video", data: { modelId: "mock-video", prompt: "it runs", duration: 3, resolution: "480p", ratio: "16:9", generateAudio: false } },
    ];
    const made10 = await runTool(ctx, "create_board", { name: `assistant board ${tag}`, nodes: goodNodes, edges: [{ source: "fox", target: "move", targetHandle: "start" }] });
    const boardId = JSON.parse(made10.content).board_id as string;
    ok("create_board builds a board", !made10.isError && Boolean(boardId), made10.content.slice(0, 120));
    const placed = (await db().select().from(schema.canvases).where(eq(schema.canvases.id, boardId)))[0]?.graph as { nodes: { id: string; position: { x: number } }[]; edges: unknown[] };
    ok("…laid out left to right, connected", placed.edges.length === 1 && placed.nodes.find((n) => n.id === "move")!.position.x > placed.nodes.find((n) => n.id === "fox")!.position.x);
    const badModel = await runTool(ctx, "create_board", { name: "x", nodes: [{ id: "a", type: "image", data: { modelId: "made-up", prompt: "x", numImages: 1, imageSize: "square_hd" } }], edges: [] });
    ok("create_board refuses a model that isn't set up", Boolean(badModel.isError) && /isn't a image model/.test(badModel.content), badModel.content.slice(0, 100));
    const badPort = await runTool(ctx, "create_board", { name: "x", nodes: goodNodes, edges: [{ source: "fox", target: "move", targetHandle: "images" }] });
    ok("create_board refuses an input that doesn't exist", Boolean(badPort.isError) && /inputs are/.test(badPort.content), badPort.content.slice(0, 100));
    const listed = JSON.parse((await runTool(ctx, "list_boards", {})).content) as { id: string }[];
    const read = JSON.parse((await runTool(ctx, "get_board", { boardId })).content) as { nodes: unknown[]; edges: unknown[] };
    ok("list_boards and get_board see it", listed.some((b) => b.id === boardId) && read.nodes.length === 2 && read.edges.length === 1);

    const before10 = Number((await db().select({ n: sql<string>`count(*)` }).from(generations))[0].n);
    const quoted = JSON.parse((await runTool(ctx, "quote_board", { boardId, mode: "all" })).content) as { quote_id: string; jobs: unknown[] };
    const after10 = Number((await db().select({ n: sql<string>`count(*)` }).from(generations))[0].n);
    ok("quote_board: 2 jobs quoted, nothing created", quoted.jobs?.length === 2 && before10 === after10, JSON.stringify(quoted).slice(0, 140));
    const early = await runTool(ctx, "run_quote", { quote_id: quoted.quote_id });
    ok("run_quote refuses before you approve", Boolean(early.isError) && /Not approved/.test(early.content));
    await db().insert(schema.agentMessages).values({ sessionId: chat.id, role: "user", content: [{ type: "text", text: "Yes, run it." }] });
    const typed = await runTool(ctx, "run_quote", { quote_id: quoted.quote_id });
    ok("…a typed yes isn't approval (only the card's button, which names the quote)", Boolean(typed.isError) && /Not approved/.test(typed.content));
    await db().insert(schema.agentMessages).values({ sessionId: chat.id, role: "user", content: [{ type: "text", text: `Yes, run quote ${quoted.quote_id}.` }] });
    const ran = await runTool(ctx, "run_quote", { quote_id: quoted.quote_id });
    const ranIds = (JSON.parse(ran.content) as { generation_ids?: string[] }).generation_ids ?? [];
    ranIds.forEach((x) => made.add(x));
    const rows10 = await settle(ranIds);
    ok("…after approval it runs the board", !ran.isError && rows10.length === 2 && rows10.every((r) => r.status === "succeeded"), rows10.map((r) => r.status).join(" "));
    const again = JSON.parse((await runTool(ctx, "quote_board", { boardId, mode: "all" })).content) as { nothing_to_run?: boolean };
    ok("quoting the unchanged board again: nothing to run, no cost", again.nothing_to_run === true);
    await deleteCanvas(user, boardId);
    await db().delete(schema.agentSessions).where(eq(schema.agentSessions.id, chat.id));
    await db().delete(schema.apps).where(eq(schema.apps.slug, slug));
  } catch (e) {
    failures++;
    console.log(`CRASH  ${(e as Error).stack ?? e}`);
  } finally {
    // Clean up everything this check created (rows; mock output files are a few bytes each).
    const ids = [...made];
    if (ids.length) {
      await db().delete(spendLedger).where(inArray(spendLedger.generationId, ids));
      await db().delete(generations).where(inArray(generations.id, ids));
    }
    console.log(`\n${failures ? `${failures} FAILED` : "ALL PASSED"} (cleaned up ${ids.length} test jobs)`);
    process.exit(failures ? 1 : 0);
  }
}
main().catch((e) => {
  console.error("CHECK CRASHED", e);
  process.exit(1);
});

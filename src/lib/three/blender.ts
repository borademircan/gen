import "server-only";
import sharp from "sharp";

// Blender models: Claude writes a Blender Python script; the blender service (services/blender) runs
// it headless, renders a Cycles still on the CPU and exports a GLB. Gen shows the GLB in a three.js
// model viewer and the still beside it. lib/three/pages runs the rounds (write, run, fix).

/** BLENDER_URL is unset or the service can't be reached. */
export class BlenderUnavailableError extends Error {
  constructor() {
    super("Blender isn't set up on this server");
  }
}

export type BlenderRun = {
  ok: boolean;
  error: string | null;
  seconds: number;
  triangles: number;
  objects: number;
  render: Buffer | null;
  glb: Buffer | null;
};

/** Runs a script: up to 10 minutes, one at a time on the server. */
export async function runBlender(script: string, opts: { width?: number; height?: number; samples?: number } = {}): Promise<BlenderRun> {
  const base = process.env.BLENDER_URL;
  if (!base) throw new BlenderUnavailableError();
  let res: Response;
  try {
    res = await fetch(new URL("/run", base), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script, width: opts.width ?? 960, height: opts.height ?? 540, samples: opts.samples ?? 32 }),
      // Its own 10-minute limit, plus waiting behind another model's run.
      signal: AbortSignal.timeout(30 * 60 * 1000),
    });
  } catch {
    throw new BlenderUnavailableError();
  }
  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string | null;
    render_error?: string;
    export_error?: string;
    seconds?: number;
    triangles?: number;
    objects?: number;
    render?: string | null;
    glb?: string | null;
  } | null;
  if (!res.ok || !body) throw new Error(body?.error ?? `Blender failed (${res.status})`);
  const error = body.error ?? (body.glb ? null : (body.export_error ?? "Blender made no model"));
  return {
    ok: Boolean(body.ok) && !error,
    error: error ?? null,
    seconds: body.seconds ?? 0,
    triangles: body.triangles ?? 0,
    objects: body.objects ?? 0,
    render: body.render ? Buffer.from(body.render, "base64") : null,
    glb: body.glb ? Buffer.from(body.glb, "base64") : null,
  };
}

export const BLENDER_SYSTEM = [
  "You write one Python script for Blender 5.2 (bpy) that builds a 3D model or scene. Gen runs it in background mode on an empty scene (no default cube, camera or light), then renders a still with Cycles and exports the scene as a GLB that people orbit in a web viewer.",
  "Start the script with a comment line naming the model in a few words (it becomes its title).",
  "Use only bpy, bmesh, mathutils, math and random (seed it). No file, network or OS access, no add-ons, no image files: everything is built and coloured in code.",
  "Real-world scale in metres, Z up, the ground at z = 0. Give objects clear names. Build with bmesh or bpy.ops.mesh primitives; modifiers (bevel, array, solidify, mirror, subdivision) are fine, they're applied on export. Keep it under about 300k triangles.",
  "Materials: one Principled BSDF per material, with Base Color, Roughness and Metallic set (glass: Transmission Weight 1, low roughness; emissive lights: Emission Color and Strength). The web viewer shows only these Principled values, so each Base Color must look right on its own; procedural texture nodes may add detail, but they show only in the render.",
  "Add a camera aimed at the subject with a good composition and set scene.camera. Light it for a beautiful render: a Sun light plus a world sky (a Sky Texture or a soft Background colour), and practical lights where they belong.",
  "Don't render, export, save or quit: Gen does that.",
  "Reply with the Python script only, no explanation. A ```python fence is fine.",
].join("\n");

/** The script in Claude's reply (fenced or not). */
export function extractPython(text: string): string {
  const fence = text.match(/```(?:python|py)?\s*\n([\s\S]*?)```/i);
  const script = (fence ? fence[1] : text).trim();
  if (!/\bbpy\b/.test(script)) throw new Error("Claude didn't write a Blender script");
  return script;
}

/** A short title for the model from the script's first comment line, or the prompt. */
export function scriptTitle(script: string, prompt: string): string {
  const first = script.match(/^\s*#\s*(.+)$/m)?.[1]?.trim();
  return (first && first.length < 80 ? first : prompt).replace(/\s+/g, " ").slice(0, 80);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The sky the viewer lights the model with, read from the Cycles render: colours 0–1 (sRGB) and brightness. */
export type ViewerSky = { top: number[]; horizon: number[]; ground: number[]; lum: number };

const NEUTRAL_SKY: ViewerSky = { top: [0.36, 0.5, 0.7], horizon: [0.8, 0.84, 0.88], ground: [0.25, 0.24, 0.22], lum: 0.45 };

/** Sky colours from the render: the horizon from its top band, the ground from its bottom band, and its overall brightness. */
export async function skyFromRender(png: Buffer | null | undefined): Promise<ViewerSky> {
  if (!png) return NEUTRAL_SKY;
  try {
    const { data } = await sharp(png).resize(1, 10, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const band = (k: number) => [data[k * 3] / 255, data[k * 3 + 1] / 255, data[k * 3 + 2] / 255];
    let sum = 0;
    for (let k = 0; k < 10; k++) sum += (0.2126 * data[k * 3] + 0.7152 * data[k * 3 + 1] + 0.0722 * data[k * 3 + 2]) / 255;
    // A render's top edge is usually sky near the horizon (cameras look slightly down); the sky above is darker.
    const sky = band(0);
    return { top: sky.map((v) => v * 0.55), horizon: sky, ground: band(9), lum: sum / 10 };
  } catch {
    return NEUTRAL_SKY;
  }
}

/**
 * The 3D page for a Blender model: the GLB embedded, lit by the render's sky. Starts where Blender's
 * camera was. Orbit mode turns around what the camera looks at; Walk mode moves through the model at
 * eye height (WASD, mouse look, stairs and slopes, walls stop you; F flies, G walks through walls).
 */
export function modelViewerHtml(glb: Buffer, title: string, sky: ViewerSky = NEUTRAL_SKY): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
html,body{margin:0;height:100%;overflow:hidden;background:#0f1115;font:12px/1.4 system-ui,sans-serif;color:#e8eaee}
canvas{display:block;outline:none}
#bar{position:fixed;top:12px;left:12px;display:flex;gap:4px;padding:3px;border-radius:999px;background:rgba(15,17,21,.6);backdrop-filter:blur(8px)}
#bar button{border:0;border-radius:999px;padding:5px 12px;background:transparent;color:#c9ccd3;font:inherit;cursor:pointer}
#bar button.on{background:#e8eaee;color:#0f1115}
#hint{position:fixed;left:12px;bottom:12px;max-width:calc(100% - 24px);padding:6px 10px;border-radius:8px;background:rgba(15,17,21,.6);backdrop-filter:blur(8px);color:#c9ccd3;pointer-events:none}
#hint b{color:#fff;font-weight:600}
</style></head>
<body><div id="bar"><button id="orbit" class="on">Orbit</button><button id="walk">Walk</button></div><div id="hint"></div>
<script type="module">
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const SKY = ${JSON.stringify(sky)};
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
const canvas = renderer.domElement;
canvas.tabIndex = 0;
document.body.appendChild(canvas);
const scene = new THREE.Scene();
const col = (c) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
const top = col(SKY.top), horizon = col(SKY.horizon), ground = col(SKY.ground);

// The sky: a gradient from the render's colours, used as the background and as the light the model reflects.
{
  const g = new THREE.SphereGeometry(1, 64, 32), pos = g.attributes.position, c = [];
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const v = y >= 0 ? horizon.clone().lerp(top, Math.pow(y, 0.55)) : horizon.clone().lerp(ground, Math.min(1, -y * 5));
    c.push(v.r, v.g, v.b);
  }
  g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  const skyScene = new THREE.Scene();
  skyScene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const env = new THREE.PMREMGenerator(renderer).fromScene(skyScene, 0).texture;
  scene.background = env;
  scene.environment = env;
  scene.environmentIntensity = 0.35 + 1.3 * SKY.lum;
}
const sun = new THREE.DirectionalLight(horizon.clone().lerp(new THREE.Color(1, 0.96, 0.9), 0.5), 0.25 + 3 * SKY.lum * SKY.lum);
scene.add(sun, sun.target, new THREE.HemisphereLight(top, ground, 0.15 + 0.6 * SKY.lum));

const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 20000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.zoomToCursor = true;
controls.screenSpacePanning = true;

const solids = [];
const ray = new THREE.Raycaster();
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
function hit(origin, dir, far) {
  ray.set(origin, dir);
  ray.far = far;
  return ray.intersectObjects(solids, false)[0] || null;
}

const b64 = "${glb.toString("base64")}";
const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
let size = 50;
new GLTFLoader().parse(bytes.buffer, "", (gltf) => {
  const model = gltf.scene;
  scene.add(model);
  model.updateMatrixWorld(true);
  model.traverse((o) => { if (o.isMesh && o.visible) solids.push(o); });
  const box = new THREE.Box3().setFromObject(model);
  size = box.getSize(new THREE.Vector3()).length() || 1;
  const centre = box.getCenter(new THREE.Vector3());
  camera.far = Math.min(Math.max(size * 2, 1000), 200000);
  const shot = gltf.cameras.find((c) => c.isPerspectiveCamera);
  if (shot) {
    // Start exactly where Blender's camera was, turning around the first thing it looks at.
    shot.getWorldPosition(camera.position);
    camera.quaternion.copy(shot.getWorldQuaternion(new THREE.Quaternion()));
    camera.fov = shot.fov;
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const h = hit(camera.position, dir, size * 2);
    controls.target.copy(camera.position).addScaledVector(dir, h ? h.distance : Math.min(30, size / 2));
  } else {
    controls.target.copy(centre);
    camera.position.copy(centre).add(new THREE.Vector3(0.75, 0.45, 0.9).normalize().multiplyScalar(size * 0.9));
  }
  camera.updateProjectionMatrix();
  controls.maxDistance = size * 3;
  sun.position.copy(controls.target).add(new THREE.Vector3(-0.6, 0.8, 0.4).multiplyScalar(Math.min(size, 500)));
  sun.target.position.copy(controls.target);
  if (size < 60) {
    const grid = new THREE.GridHelper(size * 2, 20, 0x2c313a, 0x22262d);
    grid.position.y = box.min.y;
    scene.add(grid);
  }
  controls.update();
}, (e) => console.error("Couldn't read the model", e));

// ---- Walk mode ----
const EYE = 1.7, STEP = 0.6, RADIUS = 0.35;
let mode = "orbit", fly = false, ghost = false, vy = 0, dragging = false;
const keys = new Set(), released = new Set();
const euler = new THREE.Euler(0, 0, 0, "YXZ");
const hint = document.getElementById("hint");
function hud() {
  document.getElementById("orbit").classList.toggle("on", mode === "orbit");
  document.getElementById("walk").classList.toggle("on", mode === "walk");
  hint.innerHTML = mode === "orbit"
    ? "<b>Drag</b> to turn · <b>right-drag</b> to pan · <b>scroll</b> to zoom · <b>double-click</b> a spot to walk there"
    : "<b>Click</b> then move the mouse to look (<b>Esc</b> frees it) · <b>WASD</b>/arrows to move · <b>Shift</b> run · <b>Space</b> " +
      (fly ? "up, <b>C</b> down" : "jump") + " · <b>F</b> fly " + (fly ? "on" : "off") + " · <b>G</b> walk through walls " + (ghost ? "on" : "off") +
      " · <b>double-click</b> to jump to a spot";
}
function floorAt(p) {
  // The floor under the feet, up to one stair step above them.
  const h = hit(new THREE.Vector3(p.x, p.y - EYE + STEP, p.z), DOWN, 1000);
  return h ? h.point.y : null;
}
function enterWalk(at) {
  mode = "walk";
  controls.enabled = false;
  if (at) {
    const p = at.point.clone();
    if (at.face) p.addScaledVector(at.face.normal.clone().transformDirection(at.object.matrixWorld), 0.4);
    const f = hit(p.clone().add(new THREE.Vector3(0, 1, 0)), DOWN, 1000);
    camera.position.set(p.x, (f ? f.point.y : p.y) + EYE, p.z);
    euler.setFromQuaternion(camera.quaternion);
    euler.x = 0;
    camera.quaternion.setFromEuler(euler);
    fly = false;
  } else if (floorAt(camera.position) === null || camera.position.y - floorAt(camera.position) > 4 * EYE) fly = true;
  vy = 0;
  hud();
}
function enterOrbit() {
  mode = "orbit";
  if (document.pointerLockElement) document.exitPointerLock();
  const dir = camera.getWorldDirection(new THREE.Vector3());
  const h = hit(camera.position, dir, 200);
  controls.target.copy(camera.position).addScaledVector(dir, h ? h.distance : 10);
  controls.enabled = true;
  controls.update();
  hud();
}
function centreHit() {
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  ray.far = size * 2;
  return ray.intersectObjects(solids, false)[0] || null;
}
document.getElementById("orbit").onclick = () => mode !== "orbit" && enterOrbit();
document.getElementById("walk").onclick = () => { if (mode !== "walk") enterWalk(centreHit()); canvas.focus(); };
canvas.addEventListener("dblclick", (e) => {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  ray.far = size * 2;
  const h = ray.intersectObjects(solids, false)[0];
  if (h) enterWalk(h);
});
function look(dx, dy) {
  euler.setFromQuaternion(camera.quaternion);
  euler.y -= dx * 0.0025;
  euler.x = Math.max(-1.5, Math.min(1.5, euler.x - dy * 0.0025));
  camera.quaternion.setFromEuler(euler);
}
canvas.addEventListener("pointerdown", (e) => {
  canvas.focus();
  if (mode !== "walk") return;
  dragging = true;
  if (e.pointerType === "mouse" && !document.pointerLockElement && canvas.requestPointerLock) {
    try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch {}
  }
});
addEventListener("pointerup", () => (dragging = false));
addEventListener("pointermove", (e) => {
  if (mode === "walk" && (document.pointerLockElement === canvas || dragging)) look(e.movementX, e.movementY);
});
const MOVE_KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "KeyC", "KeyQ", "KeyE"];
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === "KeyF" && mode === "walk" && !e.repeat) { fly = !fly; vy = 0; hud(); }
  if (e.code === "KeyG" && mode === "walk" && !e.repeat) { ghost = !ghost; hud(); }
  if (mode === "orbit" && ["KeyW", "KeyA", "KeyS", "KeyD"].includes(e.code)) enterWalk(null);
  if (MOVE_KEYS.includes(e.code)) { e.preventDefault(); keys.add(e.code); released.delete(e.code); }
  if (e.code.startsWith("Shift")) keys.add("Shift");
});
// A key let go is dropped after the next frame, so even a quick tap moves you.
addEventListener("keyup", (e) => { released.add(e.code); if (e.code.startsWith("Shift")) released.add("Shift"); });
addEventListener("blur", () => keys.clear());

function blocked(from, dir, dist) {
  if (ghost || fly) return false;
  for (const lift of [0.35 - EYE, -0.5]) {
    if (hit(from.clone().add(new THREE.Vector3(0, lift, 0)), dir, dist + RADIUS)) return true;
  }
  return false;
}
function walk(dt) {
  const k = (c) => keys.has(c);
  const fwd = (k("KeyW") || k("ArrowUp") ? 1 : 0) - (k("KeyS") || k("ArrowDown") ? 1 : 0);
  const side = (k("KeyD") || k("ArrowRight") ? 1 : 0) - (k("KeyA") || k("ArrowLeft") ? 1 : 0);
  const speed = (fly ? 12 : 3.5) * (k("Shift") ? (fly ? 4 : 2.6) : 1);
  const dir = camera.getWorldDirection(new THREE.Vector3());
  if (!fly) dir.y = 0;
  dir.normalize();
  const right = new THREE.Vector3().crossVectors(dir, UP).normalize();
  const move = dir.multiplyScalar(fwd).add(right.multiplyScalar(side));
  if (move.lengthSq() > 0) {
    move.normalize().multiplyScalar(speed * dt);
    // Slide along walls: try the whole step, then each horizontal part on its own.
    const parts = [move, new THREE.Vector3(move.x, move.y, 0), new THREE.Vector3(0, move.y, move.z)];
    for (const m of parts) {
      const len = Math.hypot(m.x, m.z);
      const flat = new THREE.Vector3(m.x, 0, m.z).normalize();
      if (len === 0 || !blocked(camera.position, flat, len)) { camera.position.add(m); break; }
    }
  }
  if (fly) {
    const up = (k("Space") || k("KeyE") ? 1 : 0) - (k("KeyC") || k("KeyQ") ? 1 : 0);
    camera.position.y += up * speed * dt;
    return;
  }
  const floor = floorAt(camera.position);
  if (floor === null) { vy = 0; return; }
  const feet = camera.position.y - EYE;
  if (feet <= floor + 0.02) {
    camera.position.y = floor + EYE;
    vy = k("Space") ? 4.2 : 0;
  } else vy -= 9.8 * dt;
  camera.position.y = Math.max(floor + EYE, camera.position.y + vy * dt);
}

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
addEventListener("message", (e) => {
  if (e.data && e.data.gen === "pause") renderer.setAnimationLoop(null);
  if (e.data && e.data.gen === "play") renderer.setAnimationLoop(frame);
});
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (mode === "walk") walk(dt);
  else controls.update();
  for (const c of released) keys.delete(c);
  released.clear();
  renderer.render(scene, camera);
}
hud();
renderer.setAnimationLoop(frame);
</script></body></html>`;
}

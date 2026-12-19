import "server-only";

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

/**
 * The model viewer: a three.js page with the GLB inside it (3D pages have no network), lit by a
 * soft studio environment. It starts from the camera Blender rendered from (or frames the model when
 * there's none) and turns slowly until someone drags it.
 */
export function modelViewerHtml(glb: Buffer, title: string): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#0f1115}canvas{display:block}</style></head>
<body><script type="module">
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x15181e);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const sun = new THREE.DirectionalLight(0xfff4e6, 1.2);
sun.position.set(5, 10, 6);
scene.add(sun, new THREE.HemisphereLight(0xdfe8ff, 0x3a3226, 0.5));
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.01, 5000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.6;
controls.addEventListener("start", () => (controls.autoRotate = false));
const b64 = "${glb.toString("base64")}";
const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
new GLTFLoader().parse(bytes.buffer, "", (gltf) => {
  const model = gltf.scene;
  scene.add(model);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3()).length() || 1;
  const centre = box.getCenter(new THREE.Vector3());
  const shot = gltf.cameras.find((c) => c.isPerspectiveCamera);
  if (shot) {
    // Blender's camera: same place and direction; orbit around the point it looks at, as far away as the model's centre.
    shot.getWorldPosition(camera.position);
    const dir = shot.getWorldDirection(new THREE.Vector3());
    camera.fov = shot.fov;
    controls.target.copy(camera.position).addScaledVector(dir, Math.max(camera.position.distanceTo(centre), size * 0.05));
  } else {
    controls.target.copy(centre);
    camera.position.copy(centre).add(new THREE.Vector3(0.75, 0.45, 0.9).normalize().multiplyScalar(size * 1.1));
  }
  camera.near = size / 1000;
  camera.far = size * 20;
  camera.updateProjectionMatrix();
  const grid = new THREE.GridHelper(size * 2, 20, 0x2c313a, 0x22262d);
  grid.position.y = box.min.y;
  scene.add(grid);
}, (e) => console.error("Couldn't read the model", e));
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});
</script></body></html>`;
}

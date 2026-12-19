// Copies three.js (the core and its addons) from node_modules to public/vendor/three, where 3D pages
// load it from: they have no network, so three.js has to come from Gen itself. Runs before dev and build.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const from = path.join(process.cwd(), "node_modules", "three");
const to = path.join(process.cwd(), "public", "vendor", "three");
const version = JSON.parse(readFileSync(path.join(from, "package.json"), "utf8")).version;
const stamp = path.join(to, ".version");
if (existsSync(stamp) && readFileSync(stamp, "utf8") === version) process.exit(0);

rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const f of ["three.module.js", "three.core.js"]) cpSync(path.join(from, "build", f), path.join(to, f));
cpSync(path.join(from, "examples", "jsm"), path.join(to, "addons"), { recursive: true });
writeFileSync(stamp, version);
console.log(`three.js ${version} copied to public/vendor/three`);

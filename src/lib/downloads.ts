import "server-only";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { Zip, ZipPassThrough } from "fflate";
import { z } from "zod";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { InputError } from "@/lib/generations";
import { readObject } from "@/lib/storage";

const { assets, generations, folders, folderGenerations } = schema;

/** One file in a download: where it goes in the zip, and where it is stored (or its text, for a file made on the spot). */
export type DownloadFile = StoredFile | { path: string; text: string };
/** A file in a download that comes from storage. */
export type StoredFile = { path: string; key: string };

/** A file or folder name that is safe on Windows, macOS and Linux. */
export function safeName(raw: string, fallback = "untitled"): string {
  const s = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 80)
    .trim();
  return s || fallback;
}

/** "<prompt words>-<first 8 of the id>[-n].<ext>": readable, and unique within a folder. */
export function fileName(label: string, generationId: string, index: number, count: number, key: string): string {
  const ext = key.includes(".") ? key.split(".").pop()!.toLowerCase() : "bin";
  return `${safeName(label, "item").slice(0, 60)}-${generationId.slice(0, 8)}${count > 1 ? `-${index + 1}` : ""}.${ext}`;
}

/** Library items this person may see: shared ones, and their own private ones. */
const visibleTo = (user: User) => or(isNull(generations.privateTo), eq(generations.privateTo, user.id));

export type Row = { id: string; label: string; key: string };

/** The stored files of these library items, in order, each item's files together. */
export async function filesOf(user: User, ids: string[]): Promise<Row[]> {
  if (!ids.length) return [];
  const rows = await db()
    .select({ id: generations.id, inputs: generations.inputs, key: assets.storageKey })
    .from(assets)
    .innerJoin(generations, eq(generations.id, assets.generationId))
    .where(and(inArray(generations.id, ids), eq(generations.status, "succeeded"), visibleTo(user)))
    .orderBy(asc(generations.createdAt), asc(assets.createdAt));
  return rows.map((r) => ({ id: r.id, label: typeof r.inputs?.prompt === "string" ? r.inputs.prompt : "", key: r.key }));
}

/** Names each item's files inside `dir` (an item with several files gets -1, -2…). */
export function place(dir: string, rows: Row[]): StoredFile[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.id, (counts.get(r.id) ?? 0) + 1);
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const i = seen.get(r.id) ?? 0;
    seen.set(r.id, i + 1);
    return { path: `${dir}${fileName(r.label, r.id, i, counts.get(r.id)!, r.key)}`, key: r.key };
  });
}

/** One library item's files (at the top of the zip when there are several). */
export async function generationDownload(user: User, generationId: string): Promise<StoredFile[]> {
  if (!z.string().uuid().safeParse(generationId).success) throw new InputError("Not found");
  const files = place("", await filesOf(user, [generationId]));
  if (!files.length) throw new InputError("Nothing to download yet");
  return files;
}

/**
 * A project's or folder's library items as a folder tree: a project's own items at its top, each of
 * its folders as a subfolder. Returns the zip's name and its files.
 */
export async function folderDownload(user: User, folderId: string): Promise<{ name: string; files: DownloadFile[] }> {
  if (!z.string().uuid().safeParse(folderId).success) throw new InputError("Folder not found");
  const [top] = await db().select().from(folders).where(eq(folders.id, folderId));
  if (!top) throw new InputError("Folder not found");
  const children = top.parentId ? [] : await db().select().from(folders).where(eq(folders.parentId, top.id)).orderBy(asc(folders.name));
  const all = [top, ...children];
  const links = await db()
    .select({ folderId: folderGenerations.folderId, generationId: folderGenerations.generationId })
    .from(folderGenerations)
    .where(inArray(folderGenerations.folderId, all.map((f) => f.id)));
  const rows = await filesOf(user, [...new Set(links.map((l) => l.generationId))]);

  const root = `${safeName(top.name, "project")}/`;
  const usedDirs = new Set<string>();
  const files: DownloadFile[] = [];
  for (const f of all) {
    let dir = root;
    if (f.id !== top.id) {
      // Two folders whose names clean up the same get "name (2)".
      let name = safeName(f.name, "folder");
      for (let n = 2; usedDirs.has(name.toLowerCase()); n++) name = `${safeName(f.name, "folder")} (${n})`;
      usedDirs.add(name.toLowerCase());
      dir = `${root}${name}/`;
    }
    const inHere = new Set(links.filter((l) => l.folderId === f.id).map((l) => l.generationId));
    files.push(...place(dir, rows.filter((r) => inHere.has(r.id))));
  }
  if (!files.length) throw new InputError("There are no finished library items in here to download.");
  return { name: safeName(top.name, "project"), files };
}

/**
 * A zip of these files, streamed: each file is read only when the browser is ready for more, and
 * stored as is (pictures and videos are already compressed).
 */
export function zipStream(files: DownloadFile[]): ReadableStream<Uint8Array> {
  let next = 0;
  let out: ReadableStreamDefaultController<Uint8Array>;
  const zip = new Zip((err, chunk, final) => {
    if (err) return out.error(err);
    out.enqueue(chunk);
    if (final) out.close();
  });
  return new ReadableStream<Uint8Array>({
    start(controller) {
      out = controller;
    },
    async pull() {
      if (next > files.length) return;
      if (next === files.length) {
        next++;
        zip.end();
        return;
      }
      const f = files[next++];
      if ("text" in f) {
        const entry = new ZipPassThrough(f.path);
        zip.add(entry);
        entry.push(new TextEncoder().encode(f.text), true);
        return;
      }
      let data: Uint8Array;
      try {
        data = new Uint8Array(await readObject(f.key));
      } catch {
        // A file missing from storage: say so inside the zip instead of failing the whole download.
        const note = new ZipPassThrough(`${f.path}.missing.txt`);
        zip.add(note);
        note.push(new TextEncoder().encode("This file was missing from storage when the zip was made.\n"), true);
        return;
      }
      const entry = new ZipPassThrough(f.path);
      zip.add(entry);
      entry.push(data, true);
    },
  });
}

/** Headers that save a response as `name`, with a plain-ASCII fallback for old browsers. */
export function attachment(name: string): Record<string, string> {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
  return { "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}` };
}

"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon, cn, type IconName } from "@/components/ui";
import type { AssetView } from "@/lib/generations";
import type { SkillView } from "@/lib/skills-shared";
import type { AssistantState } from "../assistant";
import { useDictation } from "./use-dictation";

const MAX_FILES = 4;
const ACCEPT = "image/png,image/jpeg,image/webp,audio/mpeg,audio/wav,.mp3,.wav";
/** The pictures among pasted or dropped files. */
const pictures = (files: FileList) => [...files].filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type));
const toolBtn = "flex size-[30px] shrink-0 items-center justify-center rounded-control text-ink-muted transition-colors hover:bg-white/[0.07] hover:text-ink disabled:opacity-50";

/** The assistant's own chat box, at the bottom of the side column: type, dictate, or attach pictures and audio. */
export function AssistantBox({ a, onNote }: { a: AssistantState; onNote: (text: string, icon: IconName) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dictation = useDictation({
    onWords: (words) => a.setText((t) => (t ? `${t.trimEnd()} ` : "") + words),
    onError: setError,
    onNote,
  });

  // Slash commands: typing "/" lists your skills; pick one with the arrows and Enter (or Tab), or a click.
  const [skills, setSkills] = useState<SkillView[] | null>(null);
  const [pick, setPick] = useState(0);
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const query = /^\/([a-z0-9-]*)$/i.exec(a.text)?.[1]?.toLowerCase() ?? null;
  const slashOpen = query !== null && closedFor !== a.text;
  useEffect(() => {
    if (!slashOpen || skills) return;
    let cancelled = false;
    fetch("/api/skills")
      .then((r) => (r.ok ? r.json() : { skills: [] }))
      .then((d: { skills: SkillView[] }) => !cancelled && setSkills(d.skills));
    return () => {
      cancelled = true;
    };
  }, [slashOpen, skills]);
  const matches = slashOpen && skills ? skills.filter((s) => s.command.startsWith(query!) || s.name.toLowerCase().includes(query!)) : [];
  const chosen = Math.min(pick, Math.max(0, matches.length - 1));
  function chooseSkill(s: SkillView) {
    a.setText(`/${s.command} `);
    setPick(0);
    input.current?.focus();
  }

  // Grow with the text, up to 120 px.
  useEffect(() => {
    const t = input.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(120, t.scrollHeight)}px`;
  }, [a.text]);

  async function upload(files: File[]) {
    setError(null);
    const room = MAX_FILES - a.files.length;
    setUploading(true);
    for (const file of files.slice(0, room)) {
      try {
        const body = new FormData();
        body.append("file", file);
        const audio = file.type.startsWith("audio/") || /\.(mp3|wav)$/i.test(file.name);
        const res = await fetch(`/api/uploads${audio ? "?kind=audio" : ""}`, { method: "POST", body });
        const d = (await res.json().catch(() => ({}))) as { asset?: AssetView; error?: string };
        if (!d.asset) throw new Error(d.error ?? "Upload failed");
        const asset = d.asset;
        a.setFiles((list) => [...list, asset]);
        onNote(`Uploaded ${file.name}`, "upload");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Upload failed");
      }
    }
    setUploading(false);
    if (files.length > room) setError(`Up to ${MAX_FILES} files per message`);
  }

  async function send() {
    if (a.answering || uploading || dictation.transcribing) return;
    const spoken = await dictation.stop();
    if (spoken === null) return; // the dictation failed: its error shows, and nothing is sent without the words
    const text = [a.text.trim(), spoken].filter(Boolean).join(" ");
    if (!text) return setError("Type a message first");
    const files = a.files;
    setError(null);
    a.setText("");
    a.setFiles([]);
    // The chat couldn't be started: put the message back.
    if (!(await a.send(text, files))) {
      a.setText(text);
      a.setFiles(files);
    }
  }

  return (
    <div
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(false);
        const pics = pictures(e.dataTransfer.files);
        if (!pics.length) return setError("Drop a PNG, JPEG or WebP picture");
        if (!uploading) void upload(pics);
      }}
      className={cn("shrink-0 rounded-[14px] border border-line-strong bg-surface-2/95 p-1.5 transition-colors", dragging && "border-brand-mist bg-surface-3")}
    >
      <input
        ref={fileInput}
        type="file"
        hidden
        multiple
        accept={ACCEPT}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void upload(files);
        }}
      />
      {a.files.length > 0 && (
        <ul aria-label="Attached" className="flex flex-wrap gap-1.5 px-1 pt-0.5 pb-1.5">
          {a.files.map((f) => (
            <li key={f.id} className="relative size-10 overflow-hidden rounded-control border border-line bg-surface-3">
              {f.type === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element -- small preview from our /media route
                <img src={f.url.startsWith("/media/") ? `${f.url}?w=120` : f.url} alt="Attached picture" className="size-full object-cover" />
              ) : (
                <span className="flex size-full items-center justify-center" title="Attached audio">
                  <Icon name="music" className="size-4 text-brand-mist" />
                </span>
              )}
              <button
                type="button"
                aria-label="Remove this file"
                title="Remove"
                onClick={() => a.setFiles((list) => list.filter((x) => x.id !== f.id))}
                className="absolute top-0 right-0 flex size-4 items-center justify-center rounded-bl-chip bg-black/70 text-ink hover:text-danger"
              >
                <Icon name="x" className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {slashOpen && skills && (
        <div role="listbox" aria-label="Skills" className="mb-1 max-h-56 overflow-y-auto rounded-control border border-line bg-surface-3/95 p-1 [scrollbar-width:thin]">
          {matches.length ? (
            matches.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="option"
                aria-selected={i === chosen}
                onMouseEnter={() => setPick(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => chooseSkill(s)}
                className={cn("flex w-full items-baseline gap-2 rounded-chip px-2 py-1.5 text-left text-caption", i === chosen ? "bg-white/[0.08] text-ink" : "text-ink-muted")}
              >
                <span className="shrink-0 font-mono text-accent-strong">/{s.command}</span>
                <span className="min-w-0 truncate">{s.name}</span>
                <span className="ml-auto shrink-0 text-micro text-ink-faint">
                  {s.steps.length} {s.steps.length === 1 ? "step" : "steps"}
                </span>
              </button>
            ))
          ) : (
            <p className="px-2 py-1.5 text-caption text-ink-muted">
              {skills.length ? "No skill matches." : "No skills yet."}{" "}
              <Link href="/skills" className="text-accent-strong underline-offset-2 hover:underline">
                Skills page
              </Link>
            </p>
          )}
        </div>
      )}
      <textarea
        ref={input}
        rows={1}
        aria-label="Message the assistant"
        maxLength={4000}
        placeholder={dictation.recording ? "Listening…" : "Ask Gen anything"}
        value={a.text}
        onChange={(e) => {
          a.setText(e.target.value);
          setError(null);
        }}
        onPaste={(e) => {
          // A pasted screenshot is attached like an uploaded picture; pasted text goes in as usual.
          const pics = pictures(e.clipboardData.files);
          if (!pics.length) return;
          e.preventDefault();
          if (!uploading) void upload(pics);
        }}
        onKeyDown={(e) => {
          if (slashOpen && matches.length && !e.nativeEvent.isComposing) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              return setPick((chosen + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              return chooseSkill(matches[chosen]);
            }
          }
          if (slashOpen && e.key === "Escape") return setClosedFor(a.text);
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}
        className="block max-h-[120px] w-full resize-none bg-transparent px-1.5 py-[5px] text-caption leading-relaxed text-ink outline-none placeholder:text-ink-faint"
      />
      {error && (
        <p role="alert" className="px-1.5 py-0.5 text-micro text-danger">
          {error}
        </p>
      )}
      <div className="mt-1 flex items-center gap-0.5">
        <button
          type="button"
          aria-label="Upload pictures or audio"
          data-tip={uploading ? "Uploading…" : "Upload pictures or audio"}
          disabled={uploading || a.files.length >= MAX_FILES}
          onClick={() => fileInput.current?.click()}
          className={toolBtn}
        >
          <Icon name={uploading ? "refresh" : "upload"} className={cn("size-4", uploading && "animate-spin")} />
        </button>
        <button
          type="button"
          aria-pressed={dictation.recording}
          aria-label={dictation.recording ? "Stop dictating" : "Dictate"}
          data-tip={dictation.recording ? "Stop (Esc cancels)" : dictation.transcribing ? "Writing it down…" : "Dictate"}
          disabled={dictation.transcribing}
          onClick={() => void (dictation.recording ? dictation.stop() : dictation.start("chat"))}
          className={cn(toolBtn, dictation.recording && "bg-danger-soft text-danger")}
        >
          <Icon name={dictation.recording ? "stop" : dictation.transcribing ? "refresh" : "mic"} className={cn("size-4", dictation.transcribing && "animate-spin")} />
        </button>
        {dictation.recording && (
          <span className="ml-1 flex items-center gap-1.5 text-micro text-danger">
            <span className="size-[7px] animate-pulse rounded-full bg-danger" />
            {dictation.time}
          </span>
        )}
        <span className="flex-1" />
        {a.answering ? (
          <button
            type="button"
            aria-label="Stop"
            data-tip="Stop the assistant"
            data-tip-pos="end"
            onClick={() => void a.stop()}
            className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-brand-mist text-canvas transition-opacity hover:opacity-90"
          >
            <Icon name="stop" className="size-4" />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Send"
            data-tip="Ask the assistant"
            data-tip-pos="end"
            disabled={uploading || dictation.transcribing}
            onClick={() => void send()}
            className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-brand-mist text-canvas transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <Icon name="right" className="size-4 -rotate-90" />
          </button>
        )}
      </div>
    </div>
  );
}

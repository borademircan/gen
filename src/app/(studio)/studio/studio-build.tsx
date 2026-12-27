"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Icon, Spinner, cn } from "@/components/ui";
import type { StepStatus, VideoBuild } from "@/lib/studio-agents";
import { useLiveBuild } from "../use-live-build";

const POLL_MS = 700;
const COLORS = ["#ff5c8a", "#ffd23f", "#3ddc97", "#4da3ff", "#b388ff", "#ff9f40"];
const DIRECTOR = "#a855f7";
const TITLES = "#f472b6";
const SOUND = "#5ef2ff";
const color = (agent: number) => COLORS[(agent - 1) % COLORS.length];
const ASPECT: Record<string, string> = { "16:9": "16 / 9", "9:16": "9 / 16", "1:1": "1 / 1", "4:5": "4 / 5" };
const DOT: Record<StepStatus, string> = { waiting: "bg-ink-faint/40", working: "animate-pulse bg-warning", done: "bg-success", failed: "bg-danger" };

/**
 * A Studio video while a team of agents edits it (lib/studio-team): the storyboard filling in as the
 * shot agents find footage, the titles and sounds being added, a timeline of it all and the team at
 * work. When they're done, the page reloads into the editor.
 */
export function StudioBuildView({ id, initial }: { id: string; initial: VideoBuild }) {
  const router = useRouter();
  const [b, setB] = useState<VideoBuild>(initial);
  const [now, setNow] = useState(() => Date.now());

  // Each change as it happens (streamed); done, failed or gone: the saved project opens in the editor.
  useLiveBuild<VideoBuild>(`/api/studio/${id}/build`, (build) => {
    if (build) setB(build);
    setNow(Date.now());
    if (!build || build.phase === "done" || build.phase === "failed") {
      router.refresh();
      return true;
    }
  }, POLL_MS);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const total = b.shots.reduce((n, s) => n + s.d, 0) || 1;
  const shotsDone = b.shots.filter((s) => s.status === "done").length;
  const titleWorking = b.titles.find((t) => t.status === "working" && !t.agent);
  const soundWorking = b.sounds.find((s) => s.status === "working");
  const working = b.phase === "planning" ? 1 : b.shots.filter((s) => s.status === "working").length + b.titles.filter((t) => t.status === "working").length + (soundWorking ? 1 : 0);
  const seconds = Math.round((now - b.startedAt) / 1000);
  const status =
    b.phase === "planning"
      ? "The director agent is planning the video: its scenes, the footage to look for, the words on screen and the sounds."
      : b.phase === "failed"
        ? `The team stopped: ${b.error ?? "unknown error"}`
        : b.phase === "done"
          ? "Done. Opening the editor…"
          : `A team of ${b.agents} agents is editing "${b.name}": ${shotsDone} of ${b.shots.length} scenes have footage.`;

  const agentStep = (n: number) => {
    const shot = b.shots.findIndex((s) => s.status === "working" && s.agent === n);
    if (shot >= 0) return `scene ${shot + 1}: ${b.shots[shot].step ?? "working"}`;
    const title = b.titles.find((t) => t.status === "working" && t.agent === n);
    if (title) return `helping with the title “${title.text.slice(0, 30)}”`;
    return b.phase === "building" && b.shots.every((s) => s.status !== "waiting") ? "done" : "waiting";
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="truncate text-title font-semibold text-ink">{b.name || "Agents editing…"}</h1>
          <p className="text-caption text-ink-muted" role="status">
            {status}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge dot tone={b.phase === "failed" ? "danger" : "info"}>{`${working} agent${working === 1 ? "" : "s"} working`}</Badge>
          {b.shots.length > 0 && <Badge>{shotsDone} / {b.shots.length} scenes</Badge>}
          {b.titles.length > 0 && <Badge>{b.titles.filter((t) => t.status === "done").length} / {b.titles.length} titles</Badge>}
          {b.sounds.length > 0 && <Badge>{b.sounds.filter((s) => s.status === "done").length} / {b.sounds.length} sounds</Badge>}
          <Badge>{seconds}s</Badge>
        </div>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row">
        <div className="min-w-0 flex-1 space-y-4">
          {b.phase === "planning" ? (
            <div className="rounded-2xl border border-line bg-surface-1 p-4">
              <p className="mb-2 flex items-center gap-2 text-caption font-semibold text-ink">
                <i className="size-2.5 rounded-full" style={{ background: DIRECTOR }} /> The director agent&apos;s plan, as it&apos;s written
              </p>
              <pre className="max-h-[60vh] overflow-hidden whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-ink-muted">{(b.planText ?? "").slice(-2400) || "Reading the brief…"}</pre>
            </div>
          ) : (
            <>
              {/* The storyboard: one card per scene, as the shot agents fill it. */}
              <ol className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${b.ratio === "16:9" ? 200 : 130}px, 1fr))` }}>
                {b.shots.map((s, i) => {
                  const title = b.titles.find((t) => t.scene === i);
                  const sound = b.sounds.find((x) => x.scene === i);
                  const c = s.agent ? color(s.agent) : undefined;
                  return (
                    <li key={i} className="min-w-0 space-y-1.5">
                      <div
                        className={cn("relative overflow-hidden rounded-lg border bg-surface-2", s.status === "working" ? "border-transparent" : "border-line")}
                        style={{ aspectRatio: ASPECT[b.ratio] ?? "9 / 16", ...(s.status === "working" && c ? { boxShadow: `0 0 0 2px ${c}` } : {}) }}
                      >
                        {s.thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element -- the stock preview the agent picked
                          <img src={s.thumb} alt={s.label ?? ""} className={cn("size-full object-cover", s.status !== "done" && "opacity-70")} />
                        ) : (
                          <div className="flex size-full items-center justify-center text-ink-faint">
                            {s.status === "working" ? <Spinner className="size-5" /> : s.status === "failed" ? <Icon name="warning" className="size-5" /> : <Icon name="studio" className="size-5" />}
                          </div>
                        )}
                        {title?.status === "done" && (
                          <span className="absolute inset-x-2 top-1/2 -translate-y-1/2 rounded bg-black/55 px-1.5 py-1 text-center text-[11px] font-semibold leading-tight text-white">{title.text}</span>
                        )}
                        <span className="absolute top-1 left-1 rounded-full bg-black/60 px-1.5 text-[10px] font-semibold text-white">
                          {i + 1} · {s.d}s
                        </span>
                        {s.status === "working" && c && (
                          <span className="absolute right-1 bottom-1 left-1 truncate rounded px-1.5 py-0.5 text-[10px] font-semibold" style={{ background: c, color: "#111" }}>
                            Agent {s.agent} · {s.step ?? "working"}
                          </span>
                        )}
                      </div>
                      <p className="line-clamp-2 text-[11px] text-ink-muted" title={s.beat}>
                        {s.beat}
                      </p>
                      <div className="flex flex-wrap gap-1 text-[10px]">
                        {title && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-1.5 text-ink-soft" title={`Title: ${title.text}`}>
                            <i className={cn("size-1.5 rounded-full", DOT[title.status])} />
                            Title
                          </span>
                        )}
                        {sound && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-1.5 text-ink-soft" title={sound.label ?? sound.query}>
                            <i className={cn("size-1.5 rounded-full", DOT[sound.status])} />
                            {sound.label ? sound.label.slice(0, 18) : sound.query}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>

              {/* The timeline: the scenes at their lengths, with the titles and sounds under them. */}
              <div className="space-y-1 rounded-2xl border border-line bg-surface-1 p-3">
                {[
                  { name: "Scenes", items: b.shots.map((s, i) => ({ i, status: s.status, tip: s.label ?? s.query })) },
                  { name: "Titles", items: b.shots.map((_, i) => ({ i, status: b.titles.find((t) => t.scene === i)?.status, tip: b.titles.find((t) => t.scene === i)?.text })) },
                  { name: "Sounds", items: b.shots.map((_, i) => ({ i, status: b.sounds.find((x) => x.scene === i)?.status, tip: b.sounds.find((x) => x.scene === i)?.label })) },
                ].map((lane) => (
                  <div key={lane.name} className="flex items-center gap-2">
                    <span className="w-12 shrink-0 text-[10px] text-ink-faint">{lane.name}</span>
                    <div className="flex h-5 min-w-0 flex-1 gap-px">
                      {lane.items.map((x) => (
                        <span
                          key={x.i}
                          title={x.tip}
                          className={cn("h-full rounded-sm", !x.status ? "bg-transparent" : x.status === "done" ? "bg-accent/70" : x.status === "working" ? "animate-pulse bg-warning/70" : x.status === "failed" ? "bg-danger/50" : "bg-surface-3")}
                          style={{ width: `${(b.shots[x.i].d / total) * 100}%` }}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <aside className="w-full shrink-0 space-y-2 lg:w-72">
          <div className="rounded-2xl border border-line bg-surface-2 p-3">
            <p className="mb-2 text-caption font-semibold text-ink">The team</p>
            <ul className="space-y-1.5 text-caption">
              <li className="flex items-center gap-2">
                <i className="size-2.5 shrink-0 rounded-full" style={{ background: DIRECTOR, opacity: b.phase === "planning" ? 1 : 0.35 }} />
                <span className="font-medium text-ink">Director</span>
                <span className="truncate text-ink-muted">{b.phase === "planning" ? "planning" : `planned ${b.shots.length} scenes`}</span>
              </li>
              {Array.from({ length: b.shotAgents }, (_, k) => {
                const step = agentStep(k + 1);
                return (
                  <li key={k} className="flex items-center gap-2">
                    <i className="size-2.5 shrink-0 rounded-full" style={{ background: color(k + 1), opacity: step === "waiting" || step === "done" ? 0.35 : 1 }} />
                    <span className="font-medium text-ink">Agent {k + 1}</span>
                    <span className="truncate text-ink-muted" title={step}>
                      {step}
                    </span>
                  </li>
                );
              })}
              <li className="flex items-center gap-2">
                <i className="size-2.5 shrink-0 rounded-full" style={{ background: TITLES, opacity: titleWorking ? 1 : 0.35 }} />
                <span className="font-medium text-ink">Titles</span>
                <span className="truncate text-ink-muted">{titleWorking ? `writing “${titleWorking.text.slice(0, 26)}”` : b.titles.length && b.titles.every((t) => t.status !== "waiting" && t.status !== "working") ? "done" : "waiting"}</span>
              </li>
              <li className="flex items-center gap-2">
                <i className="size-2.5 shrink-0 rounded-full" style={{ background: SOUND, opacity: soundWorking ? 1 : 0.35 }} />
                <span className="font-medium text-ink">Sound</span>
                <span className="truncate text-ink-muted">{soundWorking ? `looking for “${soundWorking.query}”` : b.sounds.length && b.sounds.every((s) => s.status === "done" || s.status === "failed") ? "done" : "waiting"}</span>
              </li>
            </ul>
          </div>
          {b.log.length > 0 && (
            <div className="rounded-2xl border border-line bg-surface-2 p-3">
              <p className="mb-1.5 text-caption font-semibold text-ink">Latest</p>
              <ul className="space-y-1 text-[11px] text-ink-muted">
                {b.log.slice(0, 8).map((line, i) => (
                  <li key={`${i}-${line}`} className={cn("truncate", i === 0 && "text-ink-soft")} title={line}>
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="px-1 text-[11px] text-ink-faint">Free: stock footage from Pexels, sound effects from Openverse, titles written on your Claude plan. Add music or a voice-over in the editor afterwards.</p>
        </aside>
      </div>
    </div>
  );
}

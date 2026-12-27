"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, cn } from "@/components/ui";
import { framedLayers, layerCorner, type BuildPage, type DesignBuild } from "@/lib/design-agents";
import type { Canvas } from "@/lib/design-doc";
import { useLiveBuild } from "../use-live-build";
import { DesignView } from "./design-view";

const POLL_MS = 600;
const COLORS = ["#ff5c8a", "#ffd23f", "#3ddc97", "#4da3ff", "#b388ff", "#ff9f40", "#5ef2ff", "#f472b6"];
const PLANNER = "#a855f7";
const color = (agent: number) => COLORS[(agent - 1) % COLORS.length];
const textOn = (c: string) => (c === "#ffd23f" || c === "#5ef2ff" || c === "#3ddc97" ? "#111" : "#fff");

const canvasOf = (b: DesignBuild, p: BuildPage, i: number): Canvas => ({
  width: b.width,
  height: b.height,
  background: p.background ?? b.background,
  // The frame every page shares, under the page's own content.
  layers: [...framedLayers(b.frame, i, b.pages.length), ...p.zones.flatMap((z) => z.layers)],
});
const tokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

function Cursor({ x, y, c, label }: { x: number; y: number; c: string; label: string }) {
  return (
    <div className="pointer-events-none absolute left-0 top-0 z-10 transition-transform duration-200 ease-out" style={{ transform: `translate(${x}px, ${y}px)` }}>
      <svg width="16" height="20" viewBox="0 0 16 20" className="drop-shadow">
        <path d="M0 0v16l4.3-3.8 3.1 6.4 2.6-1.2-3-6.1h5.2z" fill={c} stroke="rgba(0,0,0,.55)" strokeWidth="1.2" />
      </svg>
      <span className="absolute left-3 top-4 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: c, color: textOn(c) }}>
        {label}
      </span>
    </div>
  );
}

/**
 * A design while a team of agents draws it (lib/design-team): the page they're on, live, with each
 * agent's zone and cursor at the layer it just added, the team beside it and every page below. When
 * they're done, the page reloads into the editor.
 */
export function DesignBuildView({ id, initial }: { id: string; initial: DesignBuild }) {
  const router = useRouter();
  const [b, setB] = useState<DesignBuild>(initial);
  const [pinned, setPinned] = useState<number | null>(null);
  const [box, setBox] = useState({ w: 640, h: 640 });
  const area = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());

  // Each change as it happens (streamed); done (or gone): the saved design opens in the editor.
  useLiveBuild<DesignBuild>(`/api/designs/${id}/build`, (build) => {
    if (build) setB(build);
    setNow(Date.now());
    if (!build || build.phase === "done") {
      router.refresh();
      return true;
    }
    return build.phase === "failed";
  }, POLL_MS);
  // The clock and the planner's cursor keep moving between updates.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: Math.max(320, window.innerHeight * 0.68) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const working = b.pages.findIndex((p) => p.status === "writing");
  // The page the team is on is always the one open: a page picked to look at gives way when they move on.
  const [lastWorking, setLastWorking] = useState(working);
  if (working !== lastWorking) {
    setLastWorking(working);
    if (working >= 0) setPinned(null);
  }
  const lastDone = b.pages.map((p) => p.status).lastIndexOf("done");
  const shown = pinned ?? (working >= 0 ? working : Math.max(0, lastDone));
  const page = b.pages[shown];
  const scale = Math.min(box.w / b.width, box.h / b.height, 1);
  const layers = (b.frame?.length ?? 0) * b.pages.length + b.pages.reduce((n, p) => n + p.zones.reduce((m, z) => m + z.layers.length, 0), 0);
  const busy = b.pages.flatMap((p) => p.zones.filter((z) => z.status === "writing"));
  const planningPage = b.pages.findIndex((p) => p.planning);
  const seconds = Math.round((now - b.startedAt) / 1000);
  const tail = (b.planText ?? "").slice(-1400);

  const status =
    b.phase === "planning"
      ? "The planner agent is outlining the design: its look, its pages and the first page's zones."
      : b.phase === "failed"
        ? `The team stopped: ${b.error ?? "unknown error"}`
        : b.phase === "done"
          ? "Done. Opening the editor…"
          : `A team of ${b.agents} agents is drawing "${b.name}"${b.pages.length > 1 ? `, one page at a time: page ${working + 1 || lastDone + 1} of ${b.pages.length}` : ""}.`;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-3 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="truncate text-title font-semibold text-ink">{b.name || "Agents designing…"}</h1>
          <p className="text-caption text-ink-muted" role="status">
            {status}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge dot tone={b.phase === "failed" ? "danger" : "info"}>{b.phase === "planning" ? "1 agent working" : `${busy.length + (planningPage >= 0 ? 1 : 0)} agents working`}</Badge>
          <Badge>{layers} layers</Badge>
          {b.pages.length > 0 && <Badge>{b.pages.filter((p) => p.status === "done").length} / {b.pages.length} pages</Badge>}
          <Badge>{seconds}s</Badge>
          {b.usage && (b.usage.input + b.usage.cacheRead + b.usage.output > 0) && (
            <Badge>
              <span title={`Input ${b.usage.input.toLocaleString()} · cache read ${b.usage.cacheRead.toLocaleString()} · cache write ${b.usage.cacheWrite.toLocaleString()} · output ${b.usage.output.toLocaleString()}`}>
                {tokens(b.usage.input + b.usage.cacheRead + b.usage.cacheWrite + b.usage.output)} tokens
              </span>
            </Badge>
          )}
          {b.phase === "failed" && (
            <Link href={`/designs/${id}?editor=1`}>
              <Button size="sm" variant="primary">
                Open what they drew
              </Button>
            </Link>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row">
        <div ref={area} className="flex min-w-0 flex-1 items-center justify-center rounded-2xl border border-line bg-surface-1 p-3" style={{ minHeight: box.h + 24 }}>
          {page ? (
            <div className="relative shadow-xl" style={{ width: b.width * scale, height: b.height * scale }}>
              <DesignView doc={canvasOf(b, page, shown)} images={{}} scale={scale} />
              {page.status === "writing" &&
                page.zones.map((z) => {
                  const c = color(z.agent);
                  return (
                    <div
                      key={z.id}
                      className={cn("pointer-events-none absolute rounded-sm border border-dashed transition-opacity", z.status === "writing" ? "opacity-90" : "opacity-30")}
                      style={{ left: z.x * scale, top: z.y * scale, width: z.w * scale, height: z.h * scale, borderColor: c }}
                    >
                      <span className="absolute -top-px left-0 -translate-y-full rounded-t px-1.5 text-[10px] font-semibold" style={{ background: c, color: textOn(c) }}>
                        {z.name}
                      </span>
                    </div>
                  );
                })}
              {page.status === "writing" &&
                page.zones
                  .filter((z) => z.status === "writing")
                  .map((z) => {
                    const last = z.layers[z.layers.length - 1];
                    const at = last ? layerCorner(last) : { x: z.x + z.w * 0.3, y: z.y + Math.min(z.h, 40) };
                    const x = Math.max(z.x, Math.min(z.x + z.w, at.x)) * scale - 4;
                    const y = Math.max(z.y, Math.min(z.y + z.h, at.y)) * scale - 4;
                    return <Cursor key={z.id} x={x} y={y} c={color(z.agent)} label={`Agent ${z.agent} · ${z.name}`} />;
                  })}
              {page.planning && <Cursor x={(b.width * scale) / 2 + Math.cos(now / 700) * 60} y={(b.height * scale) / 2 + Math.sin(now / 900) * 40} c={PLANNER} label="Planner agent · splitting this page" />}
            </div>
          ) : (
            <div className="relative overflow-hidden rounded-lg border border-dashed border-line bg-surface-2" style={{ width: b.width * scale, height: b.height * scale }}>
              <Cursor x={(b.width * scale) / 2 + Math.cos(now / 700) * 80} y={(b.height * scale) / 2 + Math.sin(now / 900) * 50} c={PLANNER} label="Planner agent" />
            </div>
          )}
        </div>

        <aside className="w-full shrink-0 space-y-2 lg:w-72">
          <div className="rounded-2xl border border-line bg-surface-2 p-3">
            <p className="mb-2 text-caption font-semibold text-ink">The team</p>
            <ul className="space-y-1.5 text-caption">
              <li className="flex items-center gap-2">
                <i className="size-2.5 shrink-0 rounded-full" style={{ background: PLANNER, opacity: b.phase === "planning" || planningPage >= 0 ? 1 : 0.35 }} />
                <span className="font-medium text-ink">Planner agent</span>
                <span className="truncate text-ink-muted">
                  {b.phase === "planning" ? "outlining" : planningPage >= 0 ? `splitting page ${planningPage + 1}` : "waiting"}
                </span>
              </li>
              {b.frameStatus && (
                <li className="flex items-center gap-2">
                  <i className="size-2.5 shrink-0 rounded-full" style={{ background: "#ffffff", opacity: b.frameStatus === "writing" ? 1 : 0.35 }} />
                  <span className="font-medium text-ink">Frame agent</span>
                  <span className="truncate text-ink-muted">
                    {b.frameStatus === "writing" ? "drawing the header and footer" : b.frameStatus === "failed" ? "didn't come out" : `done · ${b.frame?.length ?? 0} layers`}
                  </span>
                </li>
              )}
              {Array.from({ length: b.agents }, (_, i) => {
                const z = page?.zones.find((x) => x.agent === i + 1);
                return (
                  <li key={i} className="flex items-center gap-2">
                    <i className="size-2.5 shrink-0 rounded-full" style={{ background: color(i + 1), opacity: z?.status === "writing" ? 1 : 0.35 }} />
                    <span className="font-medium text-ink">Agent {i + 1}</span>
                    <span className="truncate text-ink-muted">{z ? `${z.name} · ${z.status === "writing" ? "drawing" : z.status === "failed" ? "didn't come out" : z.status} · ${z.layers.length} layers` : "waiting"}</span>
                  </li>
                );
              })}
            </ul>
          </div>
          {b.phase === "planning" && (
            <div className="rounded-2xl border border-line bg-surface-2 p-3">
              <p className="mb-1 text-caption font-semibold text-ink">The plan, as it&apos;s written</p>
              <pre className="max-h-72 overflow-hidden whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-ink-muted">{tail || "Reading the brief…"}</pre>
            </div>
          )}
          {page && b.phase !== "planning" && (
            <div className="rounded-2xl border border-line bg-surface-2 p-3 text-caption">
              <p className="font-semibold text-ink">{page.name}</p>
              <p className="mt-1 text-ink-muted">{page.brief}</p>
            </div>
          )}
        </aside>
      </div>

      {b.pages.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {b.pages.map((p, i) => {
            const s = 96 / Math.max(b.width, b.height);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPinned(pinned === i ? null : i)}
                className={cn("shrink-0 rounded-lg border p-1 text-left", i === shown ? "border-accent" : "border-line")}
                title={pinned === i ? "Follow the team again" : `Show ${p.name}`}
              >
                <div className="relative overflow-hidden rounded" style={{ width: b.width * s, height: b.height * s }}>
                  <DesignView doc={canvasOf(b, p, i)} images={{}} scale={s} />
                  {p.status !== "done" && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-center text-[10px] font-semibold text-white">
                      {p.planning ? "planning" : p.status === "writing" ? "drawing" : p.status === "failed" ? "failed" : "waiting"}
                    </span>
                  )}
                </div>
                <span className="mt-1 block max-w-24 truncate text-[10px] text-ink-muted">
                  {i + 1}. {p.name}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { IconButton, cn } from "@/components/ui";
import { useIdle } from "@/components/use-idle";

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// The 3D page's frame, with a player bar (play or pause, start again, how long it's been running)
// and a fullscreen button. The page itself is sandboxed: Gen only sends it "pause" and "play", and
// it reports its time back (lib/three/page's framedPage).
/** `fill`: the frame takes the whole window (a shared page's own view). */
export function ThreeFrame({ srcDoc, title, fill }: { srcDoc: string; title: string; fill?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [full, setFull] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [t, setT] = useState(0);
  const [run, setRun] = useState(0); // bumped to start the page again
  const { idle, wake } = useIdle(playing);

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement !== null && document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      if (e.data?.gen === "move") wake();
      else if (e.data?.gen === "time" && typeof e.data.t === "number") setT(e.data.t);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [wake]);

  function toggleFull() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.current?.requestFullscreen().catch(() => {});
  }
  function togglePlay() {
    frame.current?.contentWindow?.postMessage({ gen: playing ? "pause" : "play" }, "*");
    setPlaying(!playing);
  }
  function restart() {
    setRun((r) => r + 1);
    setT(0);
    setPlaying(true);
  }

  const hide = idle ? "pointer-events-none opacity-0" : "";
  return (
    <div ref={box} onPointerMove={wake} className={cn("group relative overflow-hidden", full || fill ? "bg-black" : "rounded-card shadow-card", idle && (full || fill) && "cursor-none")}>
      <iframe
        key={run}
        ref={frame}
        srcDoc={srcDoc}
        title={title}
        sandbox="allow-scripts allow-pointer-lock"
        referrerPolicy="no-referrer"
        className={cn("block w-full bg-black", full ? "h-screen" : fill ? "h-dvh" : "h-[70vh]")}
      />
      <IconButton
        icon={full ? "shrink" : "expand"}
        label={full ? "Exit fullscreen (Esc)" : "Fullscreen"}
        tip="end"
        variant="glass"
        size="sm"
        onClick={toggleFull}
        className={cn("absolute top-3 right-3 opacity-0 transition-opacity duration-300", idle ? "pointer-events-none" : "group-hover:opacity-100 focus-visible:opacity-100")}
      />
      <div className={cn("glass-2 absolute bottom-3 left-3 flex items-center gap-1.5 rounded-full py-1 pr-3.5 pl-1 transition-opacity duration-300", hide)}>
        <IconButton icon={playing ? "pause" : "play"} label={playing ? "Pause" : "Play"} variant="primary" size="sm" onClick={togglePlay} />
        <IconButton icon="refresh" label="Start again" variant="ghost" size="sm" onClick={restart} />
        <span className="font-mono text-caption text-ink tabular-nums">{clock(t)}</span>
      </div>
    </div>
  );
}

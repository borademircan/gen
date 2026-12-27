"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { IconButton, SubTabs, cn } from "@/components/ui";

type Width = "desktop" | "tablet" | "phone";
const WIDTHS: Record<Width, string> = { desktop: "100%", tablet: "768px", phone: "390px" };

// The page running in a sandboxed frame (no origin, so no session, API or navigating Gen; srcdoc
// because nginx forbids framing any URL of the site), at desktop, tablet or phone width, or fullscreen.
export function WebFrame({
  srcDoc,
  title,
  frameRef,
  onLoad,
  tools,
  overlay,
}: {
  srcDoc: string;
  title: string;
  /** The live builder view talks to its frame (lib/webpages/build-stage). */
  frameRef?: Ref<HTMLIFrameElement>;
  /** Called each time the frame (re)loads, e.g. after Reload. */
  onLoad?: () => void;
  /** More buttons for the toolbar (Comment). */
  tools?: ReactNode;
  /** Drawn over the frame, inside it in fullscreen too (the comment box). */
  overlay?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [width, setWidth] = useState<Width>("desktop");
  const [run, setRun] = useState(0); // bumped to load the page again

  useEffect(() => {
    const on = () => setFull(document.fullscreenElement !== null && document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  function toggleFull() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.current?.requestFullscreen().catch(() => {});
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SubTabs
          label="Width"
          value={width}
          onChange={setWidth}
          items={[
            { value: "desktop", label: "Desktop" },
            { value: "tablet", label: "Tablet" },
            { value: "phone", label: "Phone" },
          ]}
        />
        <IconButton icon="refresh" label="Reload the page" size="sm" onClick={() => setRun((r) => r + 1)} />
        <IconButton icon="expand" label="Fullscreen" size="sm" onClick={toggleFull} />
        {tools}
      </div>
      <div ref={box} className={cn("relative flex justify-center overflow-hidden", full ? "bg-black" : "rounded-card bg-surface-2 shadow-card")}>
        <iframe
          key={run}
          ref={frameRef}
          onLoad={onLoad}
          srcDoc={srcDoc}
          title={title}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          style={{ width: full ? "100%" : WIDTHS[width] }}
          className={cn("block max-w-full bg-white transition-[width] duration-300", full ? "h-screen" : "h-[75vh]")}
        />
        {overlay}
      </div>
    </div>
  );
}

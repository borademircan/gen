"use client";

import { useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/ui";

// The 3D page's frame, with a button that fills the screen with it (Esc leaves).
export function ThreeFrame({ srcDoc, title }: { srcDoc: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement !== null && document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  function toggle() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.current?.requestFullscreen().catch(() => {});
  }

  return (
    <div ref={box} className={full ? "group relative bg-black" : "group relative"}>
      <iframe
        srcDoc={srcDoc}
        title={title}
        sandbox="allow-scripts allow-pointer-lock"
        referrerPolicy="no-referrer"
        className={full ? "h-screen w-screen bg-black" : "h-[70vh] w-full rounded-card bg-black shadow-card"}
      />
      <IconButton
        icon={full ? "shrink" : "expand"}
        label={full ? "Exit fullscreen (Esc)" : "Fullscreen"}
        tip="end"
        variant="glass"
        size="sm"
        onClick={toggle}
        className="absolute top-3 right-3 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
      />
    </div>
  );
}

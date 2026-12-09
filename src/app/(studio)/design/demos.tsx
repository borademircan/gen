"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Chip, IconButton, PlayerBar, Slider, SubTabs, Tabs } from "@/components/ui";
import { Modal, Sheet, ToastProvider, useToast } from "@/components/ui/overlay";

// The interactive parts of the style guide (/design).

/** A colour swatch that reads its value from the CSS variable, so tokens are defined only once. */
export function Swatch({ token, note }: { token: string; note?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState("");
  useEffect(() => {
    if (ref.current) setValue(getComputedStyle(ref.current).getPropertyValue(`--color-${token}`).trim());
  }, [token]);
  return (
    <div ref={ref} className="min-w-0 space-y-2">
      <div className="h-16 rounded-control border border-line" style={{ background: `var(--color-${token})` }} />
      <div className="min-w-0">
        <p className="truncate text-caption font-medium text-ink">{token}</p>
        <p className="truncate font-mono text-micro text-ink-faint">{value || " "}</p>
        {note && <p className="truncate text-micro text-ink-muted">{note}</p>}
      </div>
    </div>
  );
}

export function TabsDemo() {
  const [tab, setTab] = useState("home");
  const [sub, setSub] = useState("local");
  return (
    <div className="flex flex-wrap items-center gap-6">
      <Tabs
        label="Sections"
        value={tab}
        onChange={setTab}
        items={[
          { value: "home", label: "Home" },
          { value: "explore", label: "Exploration" },
          { value: "lists", label: "Playlist" },
        ]}
      />
      <Tabs
        label="Media type"
        value={tab}
        onChange={setTab}
        items={[
          { value: "home", label: "Images", icon: "image" },
          { value: "explore", label: "Videos", icon: "video" },
          { value: "lists", label: "Sound", icon: "music" },
        ]}
      />
      <SubTabs
        label="Where Claude runs"
        value={sub}
        onChange={setSub}
        items={[
          { value: "local", label: "This computer" },
          { value: "server", label: "Server or Docker" },
        ]}
      />
    </div>
  );
}

export function ChipsDemo() {
  const genres = ["All", "Portrait", "Landscape", "Product", "Anime"];
  const [on, setOn] = useState("All");
  return (
    <div className="flex flex-wrap gap-2">
      {genres.map((g) => (
        <Chip key={g} selected={on === g} onClick={() => setOn(g)}>
          {g}
        </Chip>
      ))}
      <Chip icon="filter">Filters</Chip>
    </div>
  );
}

export function SliderDemo() {
  const [v, setV] = useState(62);
  return (
    <div className="space-y-2">
      <div className="flex justify-between text-caption text-ink-muted">
        <span>Likeness</span>
        <span className="font-mono tabular-nums">{(v / 50).toFixed(1)}</span>
      </div>
      <Slider min={0} max={100} value={v} onChange={(e) => setV(Number(e.target.value))} aria-label="Likeness" />
    </div>
  );
}

export function PlayerDemo() {
  const [playing, setPlaying] = useState(true);
  const [t, setT] = useState(156);
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return (
    <PlayerBar
      title="Night drive"
      subtitle="Music · Lyria 2"
      transport={
        <>
          <IconButton icon="prev" label="Previous" variant="ghost" size="sm" />
          <IconButton icon={playing ? "pause" : "play"} label={playing ? "Pause" : "Play"} variant="primary" onClick={() => setPlaying(!playing)} />
          <IconButton icon="next" label="Next" variant="ghost" size="sm" />
        </>
      }
      scrubber={<Slider min={0} max={195} value={t} onChange={(e) => setT(Number(e.target.value))} aria-label="Position" />}
      time={`${fmt(t)} / 3:15`}
      extra={<IconButton icon="volume" label="Volume" variant="ghost" size="sm" tip="end" />}
    />
  );
}

export function MotionDemo() {
  const [n, setN] = useState(0);
  return (
    <div className="flex flex-wrap items-center gap-4">
      <IconButton icon="refresh" label="Replay" onClick={() => setN(n + 1)} />
      <div key={`a${n}`} className="animate-rise rounded-control bg-surface-3 px-4 py-2 text-caption">rise · 240ms</div>
      <div key={`b${n}`} className="animate-fade rounded-control bg-surface-3 px-4 py-2 text-caption">fade · 180ms</div>
      <div className="rounded-control bg-surface-3 px-4 py-2 text-caption transition-transform duration-(--dur-base) ease-spring hover:scale-110">hover · spring</div>
      <div className="h-9 w-40 animate-shimmer rounded-control bg-[linear-gradient(90deg,rgb(255_255_255/0.04),rgb(255_255_255/0.12),rgb(255_255_255/0.04))] bg-[length:200%_100%]" aria-label="Loading placeholder" />
    </div>
  );
}

function OverlayButtons() {
  const [modal, setModal] = useState(false);
  const [sheet, setSheet] = useState(false);
  const toast = useToast();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <IconButton icon="expand" label="Open a modal" onClick={() => setModal(true)} />
      <IconButton icon="list" label="Open a sheet" onClick={() => setSheet(true)} />
      <IconButton icon="check" label="Success toast" variant="success" onClick={() => toast({ tone: "success", title: "Image ready", body: "Black bear · Flux Schnell · $0.003" })} />
      <IconButton icon="warning" label="Error toast" variant="danger" onClick={() => toast({ tone: "danger", title: "Generation failed", body: "The provider refused the prompt." })} />
      <IconButton icon="bell" label="Plain toast" onClick={() => toast({ tone: "neutral", title: "Copied to clipboard" })} />

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Delete 3 images?"
        description="They leave the Library and their files are removed. This can't be undone."
        actions={
          <>
            <Button variant="ghost" onClick={() => setModal(false)}>
              Cancel
            </Button>
            <Button variant="danger" icon="trash" onClick={() => setModal(false)}>
              Delete
            </Button>
          </>
        }
      />
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Image details">
        <p className="text-body text-ink-muted">A sheet slides in from the side for details and settings.</p>
      </Sheet>
    </div>
  );
}

export function OverlayDemo() {
  return (
    <ToastProvider>
      <OverlayButtons />
    </ToastProvider>
  );
}

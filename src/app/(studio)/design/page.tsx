import type { Metadata } from "next";
import type { ReactNode } from "react";
import {
  AppIcon,
  Badge,
  Button,
  ButtonGroup,
  Card,
  COVER_GRADIENTS,
  DeltaBadge,
  Dock,
  DockDivider,
  DockItem,
  EmptyState,
  Field,
  Gauge,
  ICON_PATHS,
  Icon,
  IconButton,
  IconTile,
  Input,
  ListRow,
  Logo,
  LogoMark,
  MediaCard,
  NodeCard,
  NodeWell,
  Notice,
  PageHeader,
  Panel,
  Pill,
  Port,
  PromptDock,
  Select,
  StatTile,
  StatusDot,
  Textarea,
  Thumb,
  nodeFieldClass,
  promptFieldClass,
  type ButtonVariant,
  type IconName,
} from "@/components/ui";
import { ToastView } from "@/components/ui/overlay";
import { ChipsDemo, MotionDemo, OverlayDemo, PlayerDemo, SliderDemo, Swatch, TabsDemo } from "./demos";

export const metadata: Metadata = { title: "Design system · Gen" };

// The living style guide: every token and every UI kit component, rendered from the real code.

const SECTIONS = [
  ["brand", "Brand"],
  ["colour", "Colour"],
  ["surfaces", "Surfaces"],
  ["type", "Type"],
  ["shape", "Shape & depth"],
  ["motion", "Motion"],
  ["buttons", "Buttons"],
  ["chips", "Chips & badges"],
  ["cards", "Cards"],
  ["inputs", "Inputs"],
  ["tabs", "Tabs"],
  ["media", "Lists & media"],
  ["overlays", "Overlays"],
  ["docks", "Docks"],
  ["nodes", "Node graph"],
  ["icons", "All icons"],
] as const;

function Block({ id, title, intro, children }: { id: string; title: string; intro?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 space-y-5 border-t border-line pt-10">
      <div className="space-y-1">
        <h2 className="text-title font-semibold text-ink">{title}</h2>
        {intro && <p className="max-w-2xl text-body text-ink-muted">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <p className="text-micro font-medium tracking-wider text-ink-faint uppercase">{children}</p>;
}

const COLOURS: { group: string; tokens: [string, string?][] }[] = [
  { group: "Base & surfaces", tokens: [["canvas", "page"], ["surface-1", "sidebar, wells"], ["surface-2", "cards"], ["surface-3", "raised, inputs"], ["surface-4", "selected"]] },
  { group: "Text & lines", tokens: [["ink"], ["ink-soft"], ["ink-muted"], ["ink-faint"], ["line"], ["line-strong"], ["line-focus"]] },
  { group: "Accent", tokens: [["accent"], ["accent-strong"], ["accent-soft"], ["brand-blue"], ["brand-mist"], ["brand-yellow"], ["flare-from"], ["flare-via"], ["flare-to"]] },
  { group: "Status", tokens: [["success"], ["danger"], ["warning"], ["info"]] },
  { group: "Ports", tokens: [["port-text"], ["port-image"], ["port-video"], ["port-audio"], ["port-character"], ["port-lora"], ["port-setting"]] },
];

const TYPE = [
  ["text-display", "44 / 1 · stat numbers", "€123,927"],
  ["text-headline", "32 / 38 · page titles", "Make an image"],
  ["text-title", "22 / 28 · section titles", "Recent images"],
  ["text-lead", "16 / 24 · card titles", "Minimalist black bear"],
  ["text-body", "14 / 22 · UI text", "A black bear with a pink snout, soft gradients, clear blue sky."],
  ["text-caption", "12 / 18 · hints, meta", "Flux Schnell · $0.003 · 2 min ago"],
  ["text-micro", "11 / 16 · tooltips, ports", "positive · negative · image"],
] as const;

const VARIANTS: ButtonVariant[] = ["glass", "ghost", "outline", "primary", "flare", "success", "danger"];

export default function DesignPage() {
  return (
    <div className="space-y-10 pb-24">
      <PageHeader
        eyebrow="Gen UI kit"
        title={
          <>
            Design <span className="text-flare">system</span>
          </>
        }
        description="Tokens live once in globals.css; components live in src/components/ui. Everything below is rendered from that code."
        actions={<Pill tone="accent" icon="palette">v2</Pill>}
      />

      <nav aria-label="Style guide sections" className="flex flex-wrap gap-2">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="glass-1 inline-flex h-8 items-center rounded-full px-3.5 text-caption font-medium text-ink-soft hover:bg-white/8 hover:text-ink">
            {label}
          </a>
        ))}
      </nav>

      <Block id="brand" title="Brand" intro="The Gen mark is a rounded play triangle in the primary gradient: blue #527DAA through mist #A8C5D1 to yellow #F5D76E. Use the gradient mark on dark, the mono mark on the gradient or on photos.">
        <div className="space-y-8">
          <div className="grid gap-4 lg:grid-cols-[1.3fr_2fr]">
            <Card className="flex min-h-48 flex-col justify-between gap-6">
              <Label>Primary logo</Label>
              <Logo size="lg" />
            </Card>
            <Card className="grid min-h-48 grid-cols-3 items-center gap-6">
              {[
                ["Horizontal", <Logo key="h" />],
                ["Stacked", <Logo key="s" layout="stacked" />],
                ["Monochrome", <Logo key="m" tone="mono" />],
              ].map(([label, logo]) => (
                <div key={label as string} className="flex flex-col items-center gap-4 text-ink">
                  <div className="flex h-24 items-center">{logo}</div>
                  <span className="text-caption text-ink-muted">{label}</span>
                </div>
              ))}
            </Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
            <Card className="space-y-4">
              <Label>App icons</Label>
              <div className="flex flex-wrap items-center gap-5">
                <AppIcon variant="dark" className="size-20" />
                <AppIcon variant="light" className="size-20" />
                <AppIcon variant="gradient" className="size-20" />
                <AppIcon variant="mono" className="size-20" />
              </div>
            </Card>
            <Card className="space-y-4">
              <Label>Favicons (16 / 32 / 48 px)</Label>
              <div className="flex items-center gap-5">
                <LogoMark className="size-4" />
                <LogoMark className="size-8" />
                <LogoMark className="size-12" />
              </div>
            </Card>
          </div>
          <div className="space-y-3">
            <Label>Icon kit: core (generation and flow)</Label>
            <div className="grid grid-cols-3 gap-4 sm:grid-cols-5 lg:grid-cols-10">
              {(["image", "video", "voice", "music", "flow", "assets", "parameters", "generate", "model", "export"] as IconName[]).map((n) => (
                <div key={n} className="flex flex-col items-center gap-2">
                  <IconTile icon={n} size="lg" />
                  <span className="text-caption text-ink-soft capitalize">{n}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <Label>Icon kit: UI and utilities</Label>
            <div className="grid grid-cols-4 gap-4 sm:grid-cols-7 lg:grid-cols-14">
              {(["plus", "run", "pause", "stop", "rerun", "branch", "merge", "link", "settings", "stack", "project", "canvas", "user", "system"] as IconName[]).map((n) => (
                <div key={n} className="flex flex-col items-center gap-2 text-accent-strong">
                  <Icon name={n} className="size-7" />
                  <span className="text-caption text-ink-soft">{n === "plus" ? "Add" : n[0].toUpperCase() + n.slice(1)}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr_2.4fr]">
            <Card className="space-y-3">
              <Label>Colour system: Nordic Light</Label>
              <div className="flex gap-4">
                {[["#527DAA", "bg-brand-blue"], ["#A8C5D1", "bg-brand-mist"], ["#F5D76E", "bg-brand-yellow"]].map(([hex, bg]) => (
                  <div key={hex} className="flex items-center gap-2">
                    <span className={`size-10 rounded-full ${bg}`} />
                    <span className="font-mono text-caption text-ink-soft">{hex}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="space-y-3">
              <Label>Gradient (primary)</Label>
              <div className="bg-flare h-10 rounded-full" />
            </Card>
            <Card className="space-y-3">
              <Label>Neutral (UI)</Label>
              <div className="flex flex-wrap gap-3">
                {["#0B0B0F", "#15151C", "#242431", "#38384A", "#6B6B7A", "#A3A3B2", "#E4E4EA", "#FFFFFF"].map((hex) => (
                  <div key={hex} className="flex flex-col items-center gap-1.5">
                    <span className="size-9 rounded-full border border-line-strong" style={{ background: hex }} />
                    <span className="font-mono text-micro text-ink-muted">{hex}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </Block>

      <Block id="colour" title="Colour" intro="The brand neutral scale (#0B0B0F to #FFFFFF) for surfaces and ink, blue #527DAA as the accent (mist #A8C5D1 for accent text), the blue-to-yellow primary gradient (flare) for the main AI action, and one colour per data type for canvas ports.">
        <div className="space-y-6">
          {COLOURS.map((g) => (
            <div key={g.group} className="space-y-3">
              <Label>{g.group}</Label>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
                {g.tokens.map(([t, note]) => (
                  <Swatch key={t} token={t} note={note} />
                ))}
              </div>
            </div>
          ))}
          <div className="space-y-3">
            <Label>Gradients</Label>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="bg-flare flex h-24 items-end rounded-card p-3 text-caption font-medium">bg-flare</div>
              <div className="bg-aurora flex h-24 items-end rounded-card border border-line p-3 text-caption font-medium">bg-aurora</div>
              <div className="bg-dots flex h-24 items-end rounded-card border border-line bg-surface-1 p-3 text-caption font-medium">bg-dots</div>
            </div>
            <div className="grid grid-cols-3 gap-4 sm:grid-cols-6">
              {COVER_GRADIENTS.map((g, i) => (
                <div key={g} className="aspect-square rounded-card" style={{ backgroundImage: g }} aria-label={`Cover gradient ${i + 1}`} />
              ))}
            </div>
          </div>
        </div>
      </Block>

      <Block id="surfaces" title="Surfaces & glass" intro="Solid cards for content. Three glass levels for anything that floats over media or gradients: 1 for chips, 2 for buttons and bars, 3 for docks, dialogs and toasts.">
        <div className="relative overflow-hidden rounded-panel p-6" style={{ backgroundImage: COVER_GRADIENTS[0] }}>
          <div className="grid gap-4 sm:grid-cols-3">
            {(["glass-1", "glass-2", "glass-3"] as const).map((g) => (
              <div key={g} className={`${g} rounded-card p-5`}>
                <p className="text-lead font-medium">{g}</p>
                <p className="text-caption text-ink-soft">{g === "glass-1" ? "3.5% white, blur 12" : g === "glass-2" ? "62% dark, blur 20, top highlight" : "78% dark, blur 28, float shadow"}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-5">
          {(["solid", "glass", "raised", "sunken", "outline"] as const).map((s) => (
            <Card key={s} surface={s}>
              <p className="text-body font-medium">{s}</p>
              <p className="text-caption text-ink-muted">Card surface=&quot;{s}&quot;</p>
            </Card>
          ))}
        </div>
      </Block>

      <Block id="type" title="Type" intro="Geist for words, Geist Mono for figures (prices, durations, stats) with tabular numbers.">
        <Card pad={false} className="divide-y divide-line">
          {TYPE.map(([cls, spec, sample]) => (
            <div key={cls} className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-5 py-4">
              <div className="w-44 shrink-0">
                <p className="font-mono text-caption text-accent-strong">{cls}</p>
                <p className="text-micro text-ink-faint">{spec}</p>
              </div>
              <p className={`${cls} min-w-0 flex-1 ${cls === "text-display" ? "font-mono font-medium tabular-nums" : cls === "text-headline" || cls === "text-title" ? "font-semibold" : ""}`}>{sample}</p>
            </div>
          ))}
        </Card>
      </Block>

      <Block id="shape" title="Shape & depth">
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-3">
            <Label>Radii</Label>
            <div className="flex flex-wrap items-end gap-4">
              {[
                ["rounded-chip", "8"],
                ["rounded-control", "12"],
                ["rounded-card", "20"],
                ["rounded-panel", "28"],
                ["rounded-full", "pill"],
              ].map(([r, px]) => (
                <div key={r} className="space-y-1.5 text-center">
                  <div className={`${r} size-16 border border-line-strong bg-surface-3`} />
                  <p className="font-mono text-micro text-ink-muted">{px}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <Label>Shadows & glows</Label>
            <div className="flex flex-wrap gap-4">
              {["shadow-card", "shadow-float", "shadow-glow", "shadow-glow-flare", "shadow-glow-success"].map((s) => (
                <div key={s} className={`${s} flex size-20 items-end rounded-card bg-surface-2 p-2 text-micro text-ink-muted`}>
                  {s.replace("shadow-", "")}
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <Label>Spacing</Label>
            <div className="space-y-2">
              {[
                ["1 · 4px", "w-1"],
                ["2 · 8px", "w-2"],
                ["3 · 12px", "w-3"],
                ["4 · 16px", "w-4"],
                ["card · 20px", "w-(--space-card)"],
                ["page · 24px", "w-(--space-page)"],
                ["section · 32px", "w-(--space-section)"],
              ].map(([l, w]) => (
                <div key={l} className="flex items-center gap-3">
                  <span className={`${w} h-3 rounded-sm bg-accent`} />
                  <span className="font-mono text-micro text-ink-muted">{l}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Block>

      <Block id="motion" title="Motion" intro="Fast (120ms) for hover and press, base (200ms) for state changes, slow (320ms) for media. Ease-out-soft for entrances, spring for playful hovers. Reduced-motion users get none.">
        <MotionDemo />
      </Block>

      <Block id="buttons" title="Buttons" intro="Studio buttons are icon-only: the label is the tooltip and the accessible name. Hover any of them. Text buttons are for sign-in, the setup wizard and dialog confirms.">
        <div className="space-y-6">
          <div className="space-y-3">
            <Label>IconButton · variants</Label>
            <div className="flex flex-wrap items-center gap-3">
              {VARIANTS.map((v) => (
                <IconButton key={v} icon={v === "danger" ? "trash" : v === "success" || v === "flare" ? "sparkles" : "download"} label={`variant="${v}"`} variant={v} />
              ))}
              <IconButton icon="refresh" label="busy" busy />
              <IconButton icon="share" label="disabled" disabled />
            </div>
          </div>
          <div className="space-y-3">
            <Label>Sizes & shapes</Label>
            <div className="flex flex-wrap items-center gap-3">
              <IconButton icon="heart" label="sm" size="sm" />
              <IconButton icon="heart" label="md" />
              <IconButton icon="heart" label="lg" size="lg" />
              <IconButton icon="settings" label="square sm" shape="square" size="sm" />
              <IconButton icon="settings" label="square md" shape="square" />
              <IconButton icon="settings" label="square lg" shape="square" size="lg" />
              <ButtonGroup>
                <IconButton icon="zoomOut" label="Zoom out" variant="ghost" size="sm" />
                <IconButton icon="fit" label="Fit" variant="ghost" size="sm" />
                <IconButton icon="zoomIn" label="Zoom in" variant="ghost" size="sm" />
              </ButtonGroup>
              <ButtonGroup vertical>
                <IconButton icon="plus" label="Zoom in" variant="ghost" size="sm" tip="right" />
                <IconButton icon="minus" label="Zoom out" variant="ghost" size="sm" tip="right" />
              </ButtonGroup>
            </div>
          </div>
          <div className="space-y-3">
            <Label>Button · with words</Label>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="flare" icon="wand">AI Mode</Button>
              <Button variant="success" icon="sparkles" size="sm">Generate</Button>
              <Button variant="primary" icon="share">Share</Button>
              <Button variant="glass" icon="link">Make public</Button>
              <Button variant="outline">See all</Button>
              <Button variant="ghost">Cancel</Button>
              <Button variant="danger" icon="trash">Delete</Button>
              <Button variant="primary" busy>Signing in</Button>
            </div>
          </div>
        </div>
      </Block>

      <Block id="chips" title="Chips, pills & badges">
        <div className="space-y-5">
          <ChipsDemo />
          <div className="flex flex-wrap items-center gap-2">
            <Pill>image generation v3</Pill>
            <Pill tone="accent" icon="sparkles">Premium</Pill>
            <Pill tone="success" icon="check">Key set</Pill>
            <Pill tone="warning" icon="clock">Queued</Pill>
            <Pill tone="info">Flux Schnell</Pill>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge>draft</Badge>
            <Badge tone="accent">premium</Badge>
            <Badge tone="success" dot>succeeded</Badge>
            <Badge tone="warning" dot>running</Badge>
            <Badge tone="danger" dot>failed</Badge>
            <Badge tone="info">budget</Badge>
            <DeltaBadge value={38} />
            <DeltaBadge value={-67} />
            <DeltaBadge value={12} invert />
          </div>
          <div className="flex items-center gap-4 text-caption text-ink-muted">
            <span className="flex items-center gap-2"><StatusDot tone="success" glow /> live</span>
            <span className="flex items-center gap-2"><StatusDot tone="warning" pulse /> working</span>
            <span className="flex items-center gap-2"><StatusDot tone="danger" /> stopped</span>
            <span className="flex items-center gap-2"><StatusDot color="var(--color-port-image)" glow /> image port</span>
          </div>
        </div>
      </Block>

      <Block id="cards" title="Cards, panels & stats">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile label="Today" value="$1.42" delta={38} invertDelta caption="Up 38% on yesterday" icon="spend" />
          <StatTile label="This month" value="$27.90" delta={-12} invertDelta caption="Down 12% on last month" />
          <StatTile label="Images" value="2,792" delta={11} caption="This week" icon="image" />
          <StatTile label="Running" value="3" caption="Jobs in the queue" icon="clock" />
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Panel title="Monthly budget" subtitle="Spent of $50.00" actions={<IconButton icon="settings" label="Budget settings" variant="ghost" size="sm" tip="end" />}>
            <Gauge value={0.56} label="$27.90" sublabel="56% used" />
          </Panel>
          <Panel title="By kind" subtitle="Last 7 days" className="lg:col-span-2">
            <div className="space-y-3">
              <div className="flex h-2 overflow-hidden rounded-full">
                <span className="w-[46%] bg-port-image" />
                <span className="w-[30%] bg-port-video" />
                <span className="w-[14%] bg-port-audio" />
                <span className="w-[10%] bg-port-text" />
              </div>
              <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-body sm:grid-cols-4">
                {[["Images", "port-image", "$12.84"], ["Video", "port-video", "$8.37"], ["Sound", "port-audio", "$3.90"], ["Text", "port-text", "$2.79"]].map(([l, c, v]) => (
                  <p key={l} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-ink-muted"><StatusDot color={`var(--color-${c})`} />{l}</span>
                    <span className="font-mono tabular-nums">{v}</span>
                  </p>
                ))}
              </div>
            </div>
          </Panel>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <Notice tone="warning" title="No image models">Set FAL_KEY (or ENABLE_MOCK_PROVIDER=1 for development) and run the seed.</Notice>
          <Notice tone="danger">The provider refused the prompt.</Notice>
          <Notice tone="success">Key saved. Image models are ready.</Notice>
          <Notice tone="info">Prices are the provider&apos;s published rates.</Notice>
        </div>
        <EmptyState title="Nothing yet" icon="image">Your first generation will appear here.</EmptyState>
      </Block>

      <Block id="inputs" title="Inputs">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <Input icon="search" pill placeholder="Search prompts and models…" aria-label="Search" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Model" hint="Budget models first">
                <Select defaultValue="flux">
                  <option value="flux">Flux Schnell</option>
                  <option value="nano">Nano Banana · premium</option>
                </Select>
              </Field>
              <Field label="Images">
                <Select defaultValue="2">
                  {[1, 2, 3, 4].map((n) => <option key={n}>{n}</option>)}
                </Select>
              </Field>
              <Field label="Name">
                <Input defaultValue="Mira" />
              </Field>
              <Field label="API key" error="That key was rejected">
                <Input aria-invalid defaultValue="fal_••••••" />
              </Field>
            </div>
          </div>
          <div className="space-y-4">
            <Field label="Negative prompt">
              <Textarea rows={3} defaultValue="No text, unnecessary details, background objects, other animals or people." />
            </Field>
            <SliderDemo />
          </div>
        </div>
      </Block>

      <Block id="tabs" title="Tabs & sub-tabs" intro="Tabs switch a page's main view; sub-tabs switch within a card. Tabs with an href render as links.">
        <TabsDemo />
      </Block>

      <Block id="media" title="List rows & media cards">
        <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
          <div className="space-y-2">
            <ListRow thumb={<Thumb gradient={COVER_GRADIENTS[0]} icon="music" />} title="Night drive" subtitle="Lyria 2 · 3:15" meta="$0.06" actions={<IconButton icon="play" label="Play" size="sm" tip="end" />} />
            <ListRow active thumb={<Thumb gradient={COVER_GRADIENTS[1]} icon="mic" />} title="Narrator, warm" subtitle="ElevenLabs · 0:48" meta="$0.02" actions={<IconButton icon="pause" label="Pause" size="sm" variant="primary" tip="end" />} />
            <ListRow thumb={<Thumb gradient={COVER_GRADIENTS[2]} icon="character" round />} title="Mira" subtitle="12 photos · likeness trained" actions={<IconButton icon="more" label="More" size="sm" variant="ghost" tip="end" />} />
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <MediaCard title="Mix" subtitle="4 images · 20 min" gradient={COVER_GRADIENTS[0]} corner="image" />
            <MediaCard title="Chill" subtitle="12 clips" gradient={COVER_GRADIENTS[1]} corner="video" playable />
            <MediaCard title="Field study" subtitle="Album" gradient={COVER_GRADIENTS[2]} corner="music" selected />
            <MediaCard title="Black bear" subtitle="Flux · $0.003" gradient={COVER_GRADIENTS[3]} overlayText={false} aspect="portrait" />
            <MediaCard title="Sunset reel" subtitle="Kling · 5s" gradient={COVER_GRADIENTS[4]} overlayText={false} aspect="portrait" playable />
            <MediaCard title="Empty board" subtitle="Canvas" overlayText={false} aspect="portrait" corner="canvas" />
          </div>
        </div>
      </Block>

      <Block id="overlays" title="Tooltip, modal, sheet & toast" intro="Tooltips come from data-tip on any element. Dialogs are native <dialog>, so Esc and focus trapping work for free.">
        <OverlayDemo />
        <div className="flex flex-wrap gap-3">
          <ToastView tone="success" title="Image ready" body="Black bear · Flux Schnell · $0.003" />
          <ToastView tone="danger" title="Generation failed" body="The provider refused the prompt." />
        </div>
      </Block>

      <Block id="docks" title="Docks & floating bars">
        <div className="bg-aurora space-y-6 rounded-panel border border-line p-6">
          <PromptDock
            className="mx-auto max-w-xl"
            tools={
              <>
                <IconButton icon="clock" label="History" variant="primary" />
                <IconButton icon="image" label="Add a reference" variant="ghost" />
                <IconButton icon="character" label="Character" variant="ghost" />
                <IconButton icon="settings" label="Settings" variant="ghost" />
              </>
            }
            submit={<Button variant="success" icon="sparkles" size="sm">Generate</Button>}
          >
            <textarea rows={2} aria-label="Prompt" className={promptFieldClass} defaultValue="Minimalist illustration of a black bear with a pink snout, soft gradients, against a clear blue sky" />
          </PromptDock>
          <Dock className="mx-auto">
            <DockItem icon="home" label="Home" active />
            <DockItem icon="search" label="Search" />
            <DockItem icon="sparkles" label="Create" />
            <DockDivider />
            <DockItem icon="bell" label="Alerts" />
            <DockItem icon="character" label="Profile" />
          </Dock>
          <div className="mx-auto max-w-3xl">
            <PlayerDemo />
          </div>
        </div>
      </Block>

      <Block id="nodes" title="Node graph" intro="Canvas nodes are glass cards with a coloured title dot; each port's dot carries its data type's colour, and edges are thin white curves.">
        <div className="bg-dots relative overflow-x-auto rounded-panel border border-line bg-surface-1 p-8">
          <div className="relative flex min-w-[880px] items-start justify-between gap-10">
            <NodeCard title="Prompt" color="var(--color-port-text)" width={262} actions={<IconButton icon="sparkles" label="Generate" variant="success" size="sm" tip="end" />}>
              <NodeWell>
                <textarea rows={3} aria-label="Prompt" className={`${nodeFieldClass} resize-none`} defaultValue="A black bear with a pink snout, minimalist style, soft gradients" />
              </NodeWell>
              <div className="pb-2.5">
                <Port kind="text" side="out" label="text" />
              </div>
            </NodeCard>
            <NodeCard title="Image generator" color="var(--color-port-image)" width={262} selected running actions={<IconButton icon="x" label="Remove node" variant="ghost" size="sm" tip="end" />}>
              <div className="space-y-0.5 pt-2">
                <Port kind="text" label="prompt" />
                <Port kind="character" label="character" />
                <Port kind="image" label="references" note="(up to 4)" />
              </div>
              <NodeWell className="space-y-2">
                <label className="flex items-center justify-between gap-2 text-micro text-ink-muted">
                  Model
                  <select className={`${nodeFieldClass} w-36`} defaultValue="flux">
                    <option value="flux">Flux Schnell</option>
                  </select>
                </label>
                <label className="flex items-center justify-between gap-2 text-micro text-ink-muted">
                  Seed
                  <input className={`${nodeFieldClass} w-36`} defaultValue="12345" />
                </label>
              </NodeWell>
              <div className="border-t border-line py-1.5">
                <Port kind="image" side="out" label="image" />
              </div>
            </NodeCard>
            <NodeCard title="Preview image" color="var(--color-port-image)" width={220}>
              <div className="pt-2">
                <Port kind="image" label="image" />
              </div>
              <NodeWell className="p-0">
                <div className="aspect-[4/5] rounded-[14px]" style={{ backgroundImage: COVER_GRADIENTS[3] }} />
              </NodeWell>
            </NodeCard>
          </div>
        </div>
        <div className="flex flex-wrap gap-4 text-caption text-ink-muted">
          {(["text", "image", "video", "audio", "character", "lora", "setting"] as const).map((k) => (
            <span key={k} className="flex items-center gap-2">
              <StatusDot color={`var(--color-port-${k})`} glow />
              {k}
            </span>
          ))}
        </div>
      </Block>

      <Block id="icons" title="All icons" intro="24×24 outlines, 1.8 stroke, round caps and corners, drawn inline. Add new ones to src/components/ui/icon.tsx.">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-10">
          {(Object.keys(ICON_PATHS) as IconName[]).map((n) => (
            <div key={n} className="flex flex-col items-center gap-2 rounded-control border border-line bg-surface-2/60 px-1 py-3">
              <Icon name={n} className="size-5 text-ink-soft" />
              <span className="max-w-full truncate font-mono text-micro text-ink-faint">{n}</span>
            </div>
          ))}
        </div>
      </Block>
    </div>
  );
}

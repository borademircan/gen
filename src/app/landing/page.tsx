import type { Metadata } from "next";
import { Icon, IconTile, buttonClass, type IconName } from "@/components/ui";
import { CopyCommand } from "./copy-command";
import { RibbonLogo } from "./ribbon-logo";

// The public landing page (no sign-in): what Gen is, the explainer video, the features and how to
// run it. Everything links to the GitHub repository; the video is served from /public/landing.

const REPO = "https://github.com/borademircan/gen";
const VIDEO = "/landing/gen-explainer.mp4";

export const metadata: Metadata = {
  // Social previews need an absolute image URL: this install's public address.
  metadataBase: new URL(process.env.APP_URL || "http://localhost:3200"),
  title: "Gen: your own AI creative studio",
  description:
    "Images, video, voice and music from the best AI models, in one studio you run on your own server. Your keys, list prices, and the price before you click.",
  openGraph: {
    title: "Gen: your own AI creative studio",
    description: "Images, video, voice and music from the best AI models, in one studio you run on your own server.",
    images: ["/landing/poster.jpg"],
  },
};

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: "image", title: "Image", text: "Text to image with several models, and reference images for a consistent subject." },
  { icon: "edit", title: "Edit", text: "Change with an instruction, paint an area, extend the frame, swap a face, upscale, remove the background." },
  { icon: "video", title: "Video", text: "Text or a start frame to video, an optional end frame, and native sound where the model has it." },
  { icon: "character", title: "Characters", text: "Keep one person the same across images and videos, from reference photos or a trained LoRA." },
  { icon: "avatar", title: "Talking clips and avatars", text: "A photo and a script become a talking clip. Avatars keep a face, a voice and a style together." },
  { icon: "voice", title: "Voice and music", text: "Text to speech with ElevenLabs or Kokoro, and full songs with Suno." },
  { icon: "sparkles", title: "Animation", text: "Describe a motion graphic and Claude animates it: title cards, explainers, the video on this page." },
  { icon: "studio", title: "Studio", text: "Put clips in order, trim them, add voice-over and music with fades, and render the result." },
  { icon: "canvas", title: "Canvas", text: "Wire prompts, images and models into a pipeline. It's quoted before it runs, and unchanged steps are never paid twice." },
  { icon: "apps", title: "One-click apps", text: "Relight, Headshot, Outfit swap, Packshot, Poster, Promo video and more. Any board can be saved as an app." },
  { icon: "talk", title: "Assistant", text: "Ask in plain words. Claude plans the work, quotes it and waits for your yes before anything paid runs." },
  { icon: "library", title: "Library", text: "Search, folders, private items, re-run and download, with an alert when a long job finishes." },
];

const WHY: { icon: IconName; title: string; text: string }[] = [
  { icon: "assets", title: "Your files", text: "Every image, clip and track stays on your server, with the prompt and settings that made it." },
  { icon: "keys", title: "Your keys, list prices", text: "Bring keys for fal, BytePlus, Replicate, ElevenLabs and Suno and pay them directly. No credits, no markup." },
  { icon: "spend", title: "The price before you click", text: "Every button shows the estimated cost, and a ledger keeps totals for today, this month and each model." },
  { icon: "model", title: "Many models, one place", text: "FLUX, Nano Banana, Seedream, Seedance, Veo, Kling, Wan, ElevenLabs, Suno, HeyGen and more." },
];

const QUICK_START = "curl -fsSL https://raw.githubusercontent.com/borademircan/gen/main/scripts/install.sh | sh";

function GitHubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden="true" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

function SectionTitle({ eyebrow, title, text }: { eyebrow: string; title: string; text?: string }) {
  return (
    <div className="mx-auto mb-10 max-w-2xl text-center">
      <p className="mb-2 text-micro font-medium tracking-[0.18em] text-brand-mist uppercase">{eyebrow}</p>
      <h2 className="text-[2rem] leading-tight font-semibold tracking-tight text-ink sm:text-[2.5rem]">{title}</h2>
      {text && <p className="mt-3 text-lead text-ink-muted">{text}</p>}
    </div>
  );
}

export default function LandingPage() {
  return (
    <div className="relative min-h-screen overflow-x-clip bg-canvas text-ink">
      {/* Soft brand light behind the hero. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[900px] bg-[radial-gradient(60%_55%_at_50%_0%,rgb(82_125_170/0.32),transparent_70%)]" />
      <div aria-hidden="true" className="pointer-events-none absolute top-[420px] right-[-10%] h-[500px] w-[600px] bg-[radial-gradient(closest-side,rgb(245_215_110/0.08),transparent)]" />

      <header className="sticky top-0 z-30 border-b border-line bg-canvas/70 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3.5 sm:px-8">
        <a href="#top" className="inline-flex items-center gap-2.5">
          <RibbonLogo className="size-8" />
          <span className="text-title font-semibold tracking-tight">Gen</span>
        </a>
        <nav className="flex items-center gap-1 sm:gap-2">
          <span className="hidden items-center gap-2 sm:flex">
            <a href="#features" className={buttonClass({ variant: "ghost", size: "sm" })}>
              Features
            </a>
            <a href="#video" className={buttonClass({ variant: "ghost", size: "sm" })}>
              Video
            </a>
            <a href="#start" className={buttonClass({ variant: "ghost", size: "sm" })}>
              Get started
            </a>
          </span>
          <a href={REPO} className={buttonClass({ variant: "outline", size: "sm" })}>
            <GitHubMark className="size-3.5" />
            GitHub
          </a>
        </nav>
        </div>
      </header>

      <main id="top" className="relative z-10">
        {/* Hero */}
        <section className="mx-auto flex max-w-6xl flex-col items-center px-5 pt-10 pb-20 text-center sm:px-8 sm:pt-16">
          <RibbonLogo animate className="mb-8 size-28 drop-shadow-[0_20px_50px_rgb(82_125_170/0.45)] sm:size-36" />
          <h1 className="max-w-3xl text-[2.75rem] leading-[1.05] font-semibold tracking-[-0.03em] sm:text-[4rem]">
            Your own <span className="text-flare">AI creative studio</span>
          </h1>
          <p className="mt-5 max-w-2xl text-lead text-ink-muted sm:text-[1.125rem] sm:leading-8">
            Images, video, voice and music from the best models, in one app you run on your own server. Your keys, list prices, and the price
            before you click.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <a href={REPO} className={buttonClass({ variant: "flare", size: "lg" })}>
              <GitHubMark className="size-4" />
              Get it on GitHub
            </a>
            <a href="#video" className={buttonClass({ variant: "glass", size: "lg" })}>
              <Icon name="play" className="size-4" />
              Watch the 60-second video
            </a>
          </div>
          <p className="mt-4 text-caption text-ink-faint">Open source, MIT licensed. Runs with Docker Compose.</p>
        </section>

        {/* Video */}
        <section id="video" className="mx-auto max-w-5xl scroll-mt-20 px-5 pb-24 sm:px-8">
          <div className="rounded-[20px] bg-linear-to-br from-brand-blue/50 via-brand-mist/25 to-brand-yellow/40 p-px shadow-[0_40px_120px_-40px_rgb(82_125_170/0.6)]">
            <video className="aspect-video w-full rounded-[19px] bg-surface-1" src={VIDEO} poster="/landing/poster.jpg" controls playsInline preload="metadata">
              <a href={VIDEO}>Download the video</a>
            </video>
          </div>
          <p className="mt-3 text-center text-caption text-ink-faint">Made inside Gen with its Animation model. Turn the sound on.</p>
        </section>

        {/* Features */}
        <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-5 pb-24 sm:px-8">
          <SectionTitle eyebrow="What you can do" title="Everything in one studio" text="Make it, edit it, put it together, and keep it, without leaving the app." />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="glass-1 rounded-card border border-line p-5 transition-colors duration-(--dur-fast) hover:border-line-strong">
                <div className="mb-3 flex items-center gap-3">
                  <IconTile icon={f.icon} size="sm" />
                  <h3 className="text-lead font-semibold">{f.title}</h3>
                </div>
                <p className="text-body text-ink-muted">{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Why */}
        <section className="mx-auto max-w-6xl px-5 pb-24 sm:px-8">
          <SectionTitle
            eyebrow="Why Gen"
            title="A studio that's yours"
            text="Hosted AI studios rent you models behind credits. Gen gives you the same kind of studio as an app you run yourself."
          />
          <div className="grid gap-3 sm:grid-cols-2">
            {WHY.map((w) => (
              <div key={w.title} className="flex gap-4 rounded-card border border-line bg-surface-1/70 p-5">
                <IconTile icon={w.icon} />
                <div>
                  <h3 className="text-lead font-semibold">{w.title}</h3>
                  <p className="mt-1 text-body text-ink-muted">{w.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Quick start */}
        <section id="start" className="mx-auto max-w-3xl scroll-mt-20 px-5 pb-24 sm:px-8">
          <SectionTitle
            eyebrow="Get started"
            title="One line to install"
            text="Needs Node 22+, pnpm and Docker. One line installs and starts it; the setup wizard at localhost:3200 then creates your account and tests each provider key."
          />
          <CopyCommand command={QUICK_START} />
          <p className="mt-3 text-center text-caption text-ink-faint">
            To try it without spending anything, set <code className="font-mono text-ink-muted">ENABLE_MOCK_PROVIDER=1</code> for free mock models.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href={REPO} className={buttonClass({ variant: "flare" })}>
              <GitHubMark className="size-4" />
              View on GitHub
            </a>
            <a href={`${REPO}/blob/main/docs/self-hosting.md`} className={buttonClass({ variant: "outline" })}>
              Self-hosting guide
            </a>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-caption text-ink-faint sm:px-8">
          <span className="inline-flex items-center gap-2">
            <RibbonLogo className="size-5" />
            Gen · MIT license
          </span>
          <span className="flex gap-4">
            <a href="/landing/privacy" className="hover:text-ink">
              Privacy
            </a>
            <a href={REPO} className="hover:text-ink">
              github.com/borademircan/gen
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}

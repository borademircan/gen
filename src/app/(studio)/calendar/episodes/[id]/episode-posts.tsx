"use client";

import { useState } from "react";
import { Button, Field, Icon, IconButton, Input, StatusDot, Textarea, cn, type Tone } from "@/components/ui";
import { CAPTION_PLATFORMS, fieldProblem, hashtagCount, platformOf, tagList, type CaptionPlatformSpec, type Captions } from "@/lib/calendar-shared";
import type { PublishingView } from "@/lib/social/posts";
import { isPostPlatform, POST_STATUSES } from "@/lib/social/shared";
import { PlatformPost, useInBrowser } from "./publishing";

type Props = {
  episodeId: string;
  publishOn: string | null;
  platforms: string[];
  captions: Captions;
  dirty: boolean;
  view: PublishingView;
  /** The platform Claude is drafting now. */
  drafting: string | null;
  busy: boolean;
  onPlatforms: (platforms: string[]) => void;
  onCaptions: (captions: Captions) => void;
  onDraft: (platform: string) => void;
  onError: (message: string) => void;
};

/** A card for each platform the episode goes to, and under them the picked one's text beside its post. */
export function EpisodePosts({ platforms, captions, view, onPlatforms, onCaptions, ...rest }: Props) {
  const inBrowser = useInBrowser();
  // A platform taken off the episode still shows its post.
  const shown = [...new Set([...platforms, ...view.posts.map((p) => p.platform)])].flatMap((k) => platformOf(k) ?? []);
  const [asked, setAsked] = useState<string | null>(null);
  const picked = shown.find((p) => p.key === asked) ?? shown[0];
  const others = CAPTION_PLATFORMS.filter((p) => !platforms.includes(p.key));

  function add(key: string) {
    onPlatforms([...platforms, key]);
    setAsked(key);
  }
  function takeOff({ key, label }: CaptionPlatformSpec) {
    if (Object.values(captions[key] ?? {}).some((v) => v.trim()) && !confirm(`Take ${label} off this episode? Its text goes when you save.`)) return;
    onPlatforms(platforms.filter((k) => k !== key));
  }

  function stateOf(p: CaptionPlatformSpec): { tone: Tone; text: string; when?: string } {
    const post = view.posts.find((x) => x.platform === p.key && x.variant === "");
    if (post)
      return { ...POST_STATUSES[post.status], text: POST_STATUSES[post.status].label, when: inBrowser ? new Date(post.scheduledAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : undefined };
    const text = captions[p.key] ?? {};
    if (p.fields.some((x) => fieldProblem(p, x, text[x.key] ?? ""))) return { tone: "danger", text: "Fix the text" };
    return text[p.fields[0].key]?.trim() ? { tone: "info", text: "Text ready" } : { tone: "neutral", text: "No text yet" };
  }

  return (
    <div className="space-y-4">
      {picked ? (
        <div className="overflow-hidden rounded-card border border-line bg-surface-2 shadow-card">
          <div role="tablist" aria-label="Platform" className="grid grid-cols-2 gap-px border-b border-line bg-line @2xl:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
            {shown.map((p, i) => {
              const active = p === picked;
              const state = stateOf(p);
              return (
                <button
                  key={p.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setAsked(p.key)}
                  className={cn("relative flex min-w-0 flex-col items-start px-4 py-3 text-left transition-colors", active ? "bg-surface-3" : "bg-surface-2 hover:bg-surface-3/60", i === shown.length - 1 && i % 2 === 0 && "col-span-2 @2xl:col-span-1")}
                >
                  {active && <span aria-hidden="true" className="absolute inset-x-0 top-0 h-0.5 bg-accent" />}
                  <span className={cn("block max-w-full truncate text-body font-medium", active ? "text-ink" : "text-ink-soft")}>{p.label}</span>
                  <span className="mt-1 flex items-center gap-1.5 text-caption text-ink-muted">
                    <StatusDot tone={state.tone} />
                    {state.text}
                  </span>
                  {state.when && <span className="mt-0.5 block text-caption text-ink-muted">{state.when}</span>}
                </button>
              );
            })}
          </div>
          {shown.map((p) => {
            const on = platforms.includes(p.key);
            return (
              <div key={p.key} role="tabpanel" aria-label={p.label} hidden={p !== picked} className={cn("grid", isPostPlatform(p.key) && on && "@3xl:grid-cols-[minmax(0,1fr)_18rem]")}>
                {on && (
                  <PlatformText
                    platform={p}
                    text={captions[p.key] ?? {}}
                    onText={(field, value) => onCaptions({ ...captions, [p.key]: { ...captions[p.key], [field]: value } })}
                    onTakeOff={() => takeOff(p)}
                    drafting={rest.drafting}
                    busy={rest.busy}
                    onDraft={rest.onDraft}
                    onError={rest.onError}
                  />
                )}
                {isPostPlatform(p.key) && inBrowser && (
                  <div className={cn("p-(--space-card)", on && "border-t border-line @3xl:border-t-0 @3xl:border-l")}>
                    <PlatformPost platform={p.key} episodeId={rest.episodeId} publishOn={rest.publishOn} dirty={rest.dirty} view={view} />
                    {p.key === "instagram" && <TrialReels episodeId={rest.episodeId} publishOn={rest.publishOn} dirty={rest.dirty} view={view} />}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="rounded-card border border-dashed border-line-strong px-4 py-6 text-body text-ink-muted">Add a platform to write its text and schedule it.</p>
      )}
      {others.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Add a platform">
          <span className="mr-1 text-caption text-ink-muted">Add</span>
          {others.map((p) => (
            <button key={p.key} type="button" onClick={() => add(p.key)} className="inline-flex items-center gap-1 rounded-full border border-dashed border-line-strong px-2.5 py-1 text-caption text-ink-muted hover:text-ink">
              <Icon name="plus" className="size-3" />
              {p.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One platform's text, each field ready to paste into the platform's own box of the same name. */
function PlatformText({
  platform: p,
  text,
  onText,
  onTakeOff,
  drafting,
  busy,
  onDraft,
  onError,
}: Pick<Props, "drafting" | "busy" | "onDraft" | "onError"> & { platform: CaptionPlatformSpec; text: Record<string, string>; onText: (field: string, value: string) => void; onTakeOff: () => void }) {
  /** The field just copied, shown as a check for a moment. */
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value.trim());
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
    } catch {
      onError("Couldn't copy. Select the text and copy it instead.");
    }
  }
  return (
    <div className="min-w-0 space-y-4 p-(--space-card)">
      <div className="flex items-center gap-2">
        <h3 className="text-lead font-medium text-ink">Text</h3>
        <Button size="sm" variant="ghost" icon="sparkles" className="ml-auto" busy={drafting === p.key} disabled={drafting !== null || busy} onClick={() => onDraft(p.key)}>
          Draft with Claude
        </Button>
        <IconButton icon="x" label={`Take ${p.label} off this episode`} tip="end" variant="ghost" size="sm" onClick={onTakeOff} />
      </div>
      {p.fields.map((x) => {
        const value = text[x.key] ?? "";
        const count = x.maxHashtags ? `${hashtagCount(value)} / ${x.maxHashtags} hashtags · ` : x.kind === "tags" ? `${tagList(value).length} tags · ` : "";
        const hint = `${x.hint} · ${count}${value.length.toLocaleString("en")} / ${x.max.toLocaleString("en")}`;
        return (
          <div key={x.key} className="relative">
            <Field label={x.label} hint={hint} error={fieldProblem(p, x, value) ?? undefined}>
              {x.long ? (
                <Textarea value={value} onChange={(e) => onText(x.key, e.target.value)} maxLength={x.max} className="field-sizing-content min-h-20" />
              ) : (
                <Input type={x.kind === "url" ? "url" : "text"} value={value} onChange={(e) => onText(x.key, e.target.value)} maxLength={x.max} />
              )}
            </Field>
            <IconButton
              icon={copied === x.key ? "check" : "copy"}
              label={copied === x.key ? "Copied" : `Copy the ${p.label} ${x.label.toLowerCase()}`}
              tip="end"
              variant="ghost"
              size="sm"
              disabled={!value.trim()}
              onClick={() => void copy(x.key, value)}
              className="absolute -top-1.5 right-0"
            />
          </div>
        );
      })}
    </div>
  );
}

/**
 * Instagram trial reels for an A/B test: two versions of this episode, each with its own video (linked
 * in the Media tab "For" Instagram · version A or B), each posted once. Open when either is set.
 */
function TrialReels({ episodeId, publishOn, dirty, view }: { episodeId: string; publishOn: string | null; dirty: boolean; view: Props["view"] }) {
  const has = view.posts.some((x) => x.platform === "instagram" && x.variant !== "");
  return (
    <details open={has} className="mt-5 rounded-control border border-line">
      <summary className="cursor-pointer px-3 py-2.5 text-body font-medium text-ink">Trial reels · versions A and B (A/B tests)</summary>
      <div className="space-y-6 border-t border-line p-3">
        <p className="text-caption text-ink-muted">
          Each version goes out once, as a trial reel shown to people who don&apos;t follow you. Give each its video in the Media tab (For: Instagram · version A or B; A can use the
          episode&apos;s own video). An A/B test of the kind &ldquo;same episode, two versions&rdquo; reads both at 72 hours.
        </p>
        {(["A", "B"] as const).map((v) => (
          <PlatformPost key={v} platform="instagram" variant={v} episodeId={episodeId} publishOn={publishOn} dirty={dirty} view={view} />
        ))}
      </div>
    </details>
  );
}

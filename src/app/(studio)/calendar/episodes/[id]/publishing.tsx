"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import type { PublishingView } from "@/lib/social/posts";
import { PlaylistPicker } from "./playlist-picker";
import { accountPlatform, ACTIVE, AI_LINE, CANCELLABLE, localInput, POST_STATUSES, SOCIAL, suggestedTime, type SocialPlatform } from "@/lib/social/shared";

const REFRESH_MS = 10_000;
const never = () => () => {};
/** False on the server and the first render: times are written in the browser's own time zone. */
export const useInBrowser = () => useSyncExternalStore(never, () => true, () => false);

/** While something is on its way, looks again now and then; a post waiting for its time counts once that is near. */
export function usePostUpdates(view: PublishingView) {
  const router = useRouter();
  const active = view.posts.filter((p) => ACTIVE.includes(p.status));
  const next = active.length ? Math.min(...active.map((p) => (p.status === "scheduled" ? new Date(p.scheduledAt).getTime() : 0))) : null;
  useEffect(() => {
    if (next === null) return;
    const t = setInterval(() => {
      if (Date.now() >= next && document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [next, router]);
}

/** What ticking the AI label does on this platform, plainly: where the API has no label, a line in the text stands in. */
function aiLabelNote(platform: SocialPlatform, type: "image" | "video" | undefined): string {
  const line = (what: string) => `Adds “${AI_LINE}” on its own line at the end of the ${SOCIAL[platform].textField}: ${what}`;
  if (platform === "instagram") return "Instagram shows its “AI info” label on the post (and on the story, if Instagram takes it there).";
  if (platform === "linkedin") return line("LinkedIn's API has no AI label, so LinkedIn won't show one of its own for posts sent from Gen.");
  if (platform === "facebook")
    return type === "video"
      ? line("Facebook's API labels only Reels, and Gen posts videos as Page videos, so Facebook won't show its own label on this one.")
      : "Facebook shows its “AI info” label: Gen sets it on the post right after it goes out (it's public for those few seconds without it).";
  return "YouTube shows its “Altered or synthetic content” label on the video. YouTube asks for it when AI-made people, places or events look real.";
}

type Props = {
  platform: SocialPlatform;
  episodeId: string;
  publishOn: string | null;
  dirty: boolean;
  view: PublishingView;
  /** One version of an Instagram trial (A/B tests) instead of the episode's post. */
  variant?: "A" | "B";
};

/** Posting the episode to one platform, now or at a set time, and how that went. Drawn in the browser only. */
export function PlatformPost({ platform, episodeId, publishOn, dirty, view, variant }: Props) {
  const router = useRouter();
  const { label } = SOCIAL[platform];
  const accounts = view.accounts.filter((a) => a.platform === accountPlatform(platform));
  const post = view.posts.find((p) => p.platform === platform && p.variant === (variant ?? ""));
  const problem = variant ? view.versionProblems[variant] : view.problems[platform];
  // A version's video is shown in the Media tab ("For" … version A or B).
  const media = variant ? null : view.media[platform];
  const [accountId, setAccountId] = useState(post?.accountId ?? "");
  const [at, setAt] = useState(() => localInput(post?.status === "scheduled" ? new Date(post.scheduledAt) : suggestedTime(publishOn)));
  // Everything Gen makes is AI-made, so the label starts on; a post already set keeps its choice.
  const [altered, setAltered] = useState(post?.altered ?? true);
  const [playlistId, setPlaylistId] = useState(post?.playlistId ?? "");
  const [story, setStory] = useState(post ? post.story !== null : false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0];

  async function send(what: string, method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown>) {
    setBusy(what);
    setError(null);
    const res = await fetch(`/api/episodes/${episodeId}/posts`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ platform, ...(variant ? { variant } : {}), ...body }) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    setBusy(null);
    if (!res?.ok) setError(data?.error ?? "That didn't work. Try again.");
    router.refresh();
  }
  const schedule = () => {
    const time = new Date(at);
    if (Number.isNaN(time.getTime())) return setError("Pick a day and time");
    void send("schedule", "POST", { accountId: account?.id, at: time.toISOString(), altered, story, playlistId: playlistId || null });
  };
  const postNow = () => {
    const who = variant ? `version ${variant} as a trial reel (shown to people who don't follow ${account?.name} first)` : "this episode";
    if (confirm(`Post ${who} to ${account?.name} on ${label} now?${variant ? "" : " Everyone who can see the account will see it."}`)) void send("now", "POST", { accountId: account?.id, altered, story: variant ? false : story, playlistId: playlistId || null });
  };

  const status = post && POST_STATUSES[post.status];
  const editable = !post || post.status === "scheduled" || post.status === "failed";
  const blocked = dirty ? "Save your changes first: posts use what's saved" : account?.needsReconnect ? `The sign-in of ${account.name} ended: connect it again in Settings` : problem;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div className="space-y-4">
      <div className="flex min-h-8 items-center gap-2">
        <h3 className="text-lead font-medium text-ink">{variant ? `Version ${variant}` : "Post"}</h3>
        {status && (
          <Badge dot tone={status.tone}>
            {status.label}
          </Badge>
        )}
        {post && (CANCELLABLE.includes(post.status) || post.status === "failed") && (
          <Button size="sm" variant="ghost" className="ml-auto" busy={busy === "cancel"} disabled={busy !== null} onClick={() => void send("cancel", "DELETE", {})}>
            {post.status === "failed" ? "Clear" : "Cancel post"}
          </Button>
        )}
      </div>

      {post && (
        <div className="space-y-1 text-body text-ink-soft">
          <p>
            {new Date(post.scheduledAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            {post.accountName && ` · ${post.accountName}`}
          </p>
          {post.stats?.views !== undefined && (
            <p className="text-caption text-ink-muted">
              {[
                `${post.stats.views.toLocaleString("en-US")} ${platform === "linkedin" ? "impressions" : "views"}`,
                ...(["likes", "comments", "shares", "saves"] as const).flatMap((k) => (post.stats?.[k] ? `${post.stats[k].toLocaleString("en-US")} ${k}` : [])),
              ].join(" · ")}
            </p>
          )}
          {post.url && (
            <a href={post.url} target="_blank" rel="noreferrer" className="inline-block text-accent-strong hover:underline">
              Open the post
            </a>
          )}
        </div>
      )}

      {post?.error && <p className="text-caption text-danger">{post.error}</p>}
      {post?.commentError && <p className="text-caption text-warning">{post.commentError}</p>}
      {post?.story && post.status === "published" && (
        <p className={`text-caption ${post.story.state === "failed" ? "text-warning" : "text-ink-muted"}`}>
          {post.story.state === "done" ? "Shared to your story too." : post.story.state === "failed" ? `Story: ${post.story.error}` : "Sharing it to your story…"}
        </p>
      )}
      {post?.status === "check" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="glass" disabled={busy !== null} onClick={() => void send("settle", "PATCH", { wentOut: true })}>
            It went out
          </Button>
          <Button size="sm" variant="glass" disabled={busy !== null} onClick={() => void send("settle", "PATCH", { wentOut: false })}>
            It didn&apos;t
          </Button>
        </div>
      )}

      {editable &&
        (accounts.length === 0 ? (
          <p className="text-caption text-ink-muted">
            <Link href="/keys#posting" className="text-accent-strong hover:underline">
              Connect your {SOCIAL[platform].account}
            </Link>{" "}
            to post from here.
          </p>
        ) : (
          <>
            {media && (
              <span className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`${media.url}?w=800`} alt="" className="size-16 shrink-0 rounded-control bg-black object-contain" />
                <span className="text-caption text-ink-muted">
                  {media.count > 1
                    ? media.type === "image"
                      ? platform === "linkedin"
                        ? `A PDF document of ${media.count} pages (LinkedIn's carousel), first shown`
                        : platform === "facebook"
                          ? `An album post of ${media.count} photos, first shown`
                          : `A carousel of ${media.count} images, first shown`
                      : `A video carousel of ${media.count} clips, first shown`
                    : `The ${media.type} that will be posted`}
                </span>
              </span>
            )}
            <div className="grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-1">
              <Field label="Account">
                <Select value={account?.id} onChange={(e) => setAccountId(e.target.value)}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={`Time (${zone})`}>
                <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
              </Field>
            </div>
            {variant && (
              <p className="text-caption text-ink-muted">A trial reel: Instagram shows it to people who don&apos;t follow you first. You share the winner with your followers from the Instagram app.</p>
            )}
            {platform === "instagram" && !variant && (
              <label className="flex items-start gap-2 text-caption text-ink-muted">
                <input type="checkbox" checked={story} onChange={(e) => setStory(e.target.checked)} className="mt-0.5 accent-accent" />
                Also share it to my story (right after the post; a carousel becomes one story frame per slide, videos up to 60 s)
              </label>
            )}
            {accountPlatform(platform) === "youtube" && <PlaylistPicker key={account?.id} accountId={account?.id} value={playlistId} onChange={setPlaylistId} />}
            <label className="flex items-start gap-2 text-caption text-ink-muted">
              <input type="checkbox" checked={altered} onChange={(e) => setAltered(e.target.checked)} className="mt-0.5 accent-accent" />
              <span>
                <span className="text-ink">AI label</span> · {aiLabelNote(platform, media?.type)}
              </span>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon="clock" busy={busy === "schedule"} disabled={busy !== null || Boolean(blocked)} onClick={schedule}>
                {post?.status === "scheduled" ? "Change" : "Schedule"}
              </Button>
              <Button variant="glass" busy={busy === "now"} disabled={busy !== null || Boolean(blocked)} onClick={postNow}>
                Post now
              </Button>
            </div>
            {blocked && <p className="text-caption text-ink-muted">{blocked}</p>}
          </>
        ))}
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

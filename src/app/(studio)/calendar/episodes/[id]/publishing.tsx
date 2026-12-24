"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import type { PublishingView } from "@/lib/social/posts";
import { accountPlatform, ACTIVE, CANCELLABLE, localInput, POST_STATUSES, SOCIAL, SOCIAL_PLATFORMS, suggestedTime, type SocialPlatform } from "@/lib/social/shared";

const REFRESH_MS = 10_000;
const never = () => () => {};
/** False on the server and the first render: times are written in the browser's own time zone. */
const useInBrowser = () => useSyncExternalStore(never, () => true, () => false);

type Props = { episodeId: string; publishOn: string | null; platforms: string[]; dirty: boolean; view: PublishingView };

/** Posting the episode to Instagram, Facebook, LinkedIn and YouTube, now or at a set time. */
export function Publishing(props: Props) {
  const { platforms, view } = props;
  const router = useRouter();
  const inBrowser = useInBrowser();
  const shown = SOCIAL_PLATFORMS.filter((p) => platforms.includes(p) || view.posts.some((x) => x.platform === p));

  // While something is on its way, look again now and then; a post waiting for its time counts once that is near.
  const active = view.posts.filter((p) => ACTIVE.includes(p.status));
  const next = active.length ? Math.min(...active.map((p) => (p.status === "scheduled" ? new Date(p.scheduledAt).getTime() : 0))) : null;
  useEffect(() => {
    if (next === null) return;
    const t = setInterval(() => {
      if (Date.now() >= next && document.visibilityState === "visible") router.refresh();
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [next, router]);

  if (!shown.length || !inBrowser) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-body font-medium text-ink">Publishing</h2>
      {shown.map((p) => (
        <PlatformPost key={p} platform={p} {...props} />
      ))}
    </section>
  );
}

function PlatformPost({ platform, episodeId, publishOn, dirty, view }: Props & { platform: SocialPlatform }) {
  const router = useRouter();
  const { label } = SOCIAL[platform];
  const accounts = view.accounts.filter((a) => a.platform === accountPlatform(platform));
  const post = view.posts.find((p) => p.platform === platform);
  const problem = view.problems[platform];
  const [accountId, setAccountId] = useState(post?.accountId ?? "");
  const [at, setAt] = useState(() => localInput(post?.status === "scheduled" ? new Date(post.scheduledAt) : suggestedTime(publishOn)));
  const [altered, setAltered] = useState(post?.altered ?? false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0];

  async function send(what: string, method: "POST" | "PATCH" | "DELETE", body: Record<string, unknown>) {
    setBusy(what);
    setError(null);
    const res = await fetch(`/api/episodes/${episodeId}/posts`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ platform, ...body }) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    setBusy(null);
    if (!res?.ok) setError(data?.error ?? "That didn't work. Try again.");
    router.refresh();
  }
  const schedule = () => {
    const time = new Date(at);
    if (Number.isNaN(time.getTime())) return setError("Pick a day and time");
    void send("schedule", "POST", { accountId: account?.id, at: time.toISOString(), altered });
  };
  const postNow = () => {
    if (confirm(`Post this episode to ${account?.name} on ${label} now? Everyone who can see the account will see it.`)) void send("now", "POST", { accountId: account?.id, altered });
  };

  const status = post && POST_STATUSES[post.status];
  const editable = !post || post.status === "scheduled" || post.status === "failed";
  const blocked = dirty ? "Save your changes first: posts use what's saved" : account?.needsReconnect ? `The sign-in of ${account.name} ended: connect it again on the Keys page` : problem;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return (
    <div className="space-y-3 rounded-card border border-line p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-caption font-medium text-ink-soft">{label}</h3>
        {status && (
          <Badge dot tone={status.tone}>
            {status.label}
          </Badge>
        )}
        {post && (
          <span className="text-caption text-ink-muted">
            {new Date(post.scheduledAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            {post.accountName && ` · ${post.accountName}`}
          </span>
        )}
        {post?.url && (
          <a href={post.url} target="_blank" rel="noreferrer" className="text-caption text-accent-strong hover:underline">
            Open the post
          </a>
        )}
        {post?.stats?.views !== undefined && (
          <span className="text-caption text-ink-muted">
            {[
              `${post.stats.views.toLocaleString("en-US")} ${platform === "linkedin" ? "impressions" : "views"}`,
              ...(["likes", "comments", "shares", "saves"] as const).flatMap((k) => (post.stats?.[k] ? `${post.stats[k].toLocaleString("en-US")} ${k}` : [])),
            ].join(" · ")}
          </span>
        )}
        {post && (CANCELLABLE.includes(post.status) || post.status === "failed") && (
          <Button size="sm" variant="ghost" className="ml-auto" busy={busy === "cancel"} disabled={busy !== null} onClick={() => void send("cancel", "DELETE", {})}>
            {post.status === "failed" ? "Clear" : "Cancel post"}
          </Button>
        )}
      </div>

      {post?.error && <p className="text-caption text-danger">{post.error}</p>}
      {post?.commentError && <p className="text-caption text-warning">{post.commentError}</p>}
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
            <div className="flex flex-wrap items-end gap-3">
              {view.media && (
                <span className="size-16 shrink-0 overflow-hidden rounded-control bg-black" title={`The ${view.media.type} that will be posted`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`${view.media.url}?w=800`} alt={`The ${view.media.type} that will be posted`} className="size-full object-contain" />
                </span>
              )}
              <Field label="Account" className="min-w-40 flex-1">
                <Select value={account?.id} onChange={(e) => setAccountId(e.target.value)}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={`Time (${zone})`} className="min-w-52 flex-1">
                <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
              </Field>
              <Button variant="primary" icon="clock" busy={busy === "schedule"} disabled={busy !== null || Boolean(blocked)} onClick={schedule}>
                {post?.status === "scheduled" ? "Change" : "Schedule"}
              </Button>
              <Button variant="glass" busy={busy === "now"} disabled={busy !== null || Boolean(blocked)} onClick={postNow}>
                Post now
              </Button>
            </div>
            {accountPlatform(platform) === "youtube" && (
              <label className="flex items-start gap-2 text-caption text-ink-muted">
                <input type="checkbox" checked={altered} onChange={(e) => setAltered(e.target.checked)} className="mt-0.5 accent-accent" />
                It shows AI-made or altered people, places or events that look real (YouTube asks you to say so, and labels the video)
              </label>
            )}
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

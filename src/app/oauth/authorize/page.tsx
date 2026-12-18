import { redirect } from "next/navigation";
import { Button, Card, LogoMark, Notice } from "@/components/ui";
import { getCurrentUser } from "@/lib/auth";
import { approve, checkAuthorize, deny } from "@/lib/oauth";

// Where an app (ChatGPT, Claude) asks to use Gen for you. Signed in, you allow or deny it; allowing
// gives it a connector key, removable in Settings → API keys.

async function decide(formData: FormData) {
  "use server";
  const user = await getCurrentUser();
  const query = String(formData.get("query") ?? "");
  if (!user) redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${query}`)}`);
  const req = await checkAuthorize(Object.fromEntries(new URLSearchParams(query)));
  if ("error" in req) redirect(`/oauth/authorize?${query}`);
  if ("redirect" in req) redirect(req.redirect);
  redirect(formData.get("allow") === "1" ? await approve(user, req) : deny(req));
}

export default async function AuthorizePage({ searchParams }: PageProps<"/oauth/authorize">) {
  const sp = await searchParams;
  const query = new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : []))).toString();
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${query}`)}`);
  const req = await checkAuthorize(sp);
  if ("redirect" in req) redirect(req.redirect);

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-md space-y-5">
        <div className="flex items-center gap-3">
          <LogoMark className="size-9" />
          <h1 className="text-title font-semibold text-ink">{"error" in req ? "Can't connect" : `Connect ${req.client.name} to Gen?`}</h1>
        </div>
        {"error" in req ? (
          <Notice tone="danger">{req.error}</Notice>
        ) : (
          <>
            <div className="space-y-2 text-body text-ink-soft">
              <p>
                {req.client.name} will be able to use Gen as <span className="text-ink">{user.email}</span>: look through your library, calendar and projects, make
                changes, and price jobs.
              </p>
              <p>Nothing paid starts from it: each job comes with a link where you approve it here in Gen.</p>
              <p className="text-caption text-ink-muted">
                It returns to <code className="font-mono">{new URL(req.redirectUri).host}</code>. You can remove its access any time in API keys → Connector for ChatGPT and Claude.
              </p>
            </div>
            <form action={decide} className="flex justify-end gap-2">
              <input type="hidden" name="query" value={query} />
              <Button type="submit" name="allow" value="0" variant="ghost">
                Deny
              </Button>
              <Button type="submit" name="allow" value="1" variant="flare" icon="check">
                Allow
              </Button>
            </form>
          </>
        )}
      </Card>
    </main>
  );
}

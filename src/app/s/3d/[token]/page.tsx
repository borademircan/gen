import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ThreeFrame } from "@/app/(studio)/3d/[id]/three-frame";
import { Button, Card, Input, LogoMark, Notice } from "@/components/ui";
import { framedPage } from "@/lib/three/page";
import { publicOrigin } from "@/lib/three/origin";
import { rowHtml } from "@/lib/three/pages";
import { isUnlocked, SHARE_COOKIE, sharedThreePage, tryPassword, unlockValue } from "@/lib/three/share";

// A shared 3D page: anyone with the link sees it full-window (no Gen account needed), or after its
// password. It runs in the same sandboxed frame as in Gen: no cookies, no Gen API, no network but three.js.

export async function generateMetadata({ params }: PageProps<"/s/3d/[token]">): Promise<Metadata> {
  const row = await sharedThreePage((await params).token);
  const locked = row?.shareMode === "password";
  return { title: row && !locked ? row.title || "3D page" : "3D page", robots: { index: false, follow: false }, referrer: "no-referrer" };
}

async function unlock(formData: FormData) {
  "use server";
  const token = String(formData.get("token") ?? "");
  const result = await tryPassword(token, String(formData.get("password") ?? ""));
  if (result === "ok") {
    const row = await sharedThreePage(token);
    if (row?.sharePassword) {
      (await cookies()).set(`${SHARE_COOKIE}_${token}`, unlockValue(token, row.sharePassword), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: `/s/3d/${token}`,
        maxAge: 30 * 24 * 3600,
      });
    }
    redirect(`/s/3d/${token}`);
  }
  redirect(`/s/3d/${token}?${result}=1`);
}

export default async function SharedThreePage({ params, searchParams }: PageProps<"/s/3d/[token]">) {
  const { token } = await params;
  const row = await sharedThreePage(token);
  if (!row) notFound();
  const cookie = (await cookies()).get(`${SHARE_COOKIE}_${token}`)?.value;
  if (row.shareMode === "password" && !isUnlocked(token, row.sharePassword, cookie)) {
    const sp = await searchParams;
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <Card className="w-full max-w-sm space-y-4">
          <div className="flex items-center gap-3">
            <LogoMark className="size-8" />
            <h1 className="text-title font-semibold text-ink">This 3D page has a password</h1>
          </div>
          {sp.wrong && <Notice tone="danger">That password isn&apos;t right.</Notice>}
          {sp.wait && <Notice tone="danger">Too many wrong passwords. Try again in 15 minutes.</Notice>}
          <form action={unlock} className="flex gap-2">
            <input type="hidden" name="token" value={token} />
            <Input type="password" name="password" placeholder="Password" aria-label="Password" required autoFocus className="flex-1" />
            <Button type="submit" icon="lock">
              Open
            </Button>
          </form>
        </Card>
      </main>
    );
  }
  const html = await rowHtml(row);
  if (!html) notFound();
  return (
    <main className="h-dvh bg-black">
      <ThreeFrame srcDoc={framedPage(html, await publicOrigin())} title={row.title || "3D page"} fill />
    </main>
  );
}

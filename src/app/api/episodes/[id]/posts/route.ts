import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import type { User } from "@/db/schema";
import { cancelPost, schedulePost, settlePost } from "@/lib/social/posts";

const handler = (action: (user: User, episodeId: string, body: unknown) => Promise<void>) =>
  async function handle(req: Request, ctx: RouteContext<"/api/episodes/[id]/posts">) {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    try {
      await action(user, (await ctx.params).id, await req.json().catch(() => null));
      return NextResponse.json({ ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  };

// POST { platform, accountId, at? }: schedules the post, or sends it now without `at`.
export const POST = handler(schedulePost);
// PATCH { platform, wentOut }: settles a post whose outcome wasn't clear.
export const PATCH = handler(settlePost);
// DELETE { platform }: takes it off the schedule.
export const DELETE = handler(cancelPost);

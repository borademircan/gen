import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { InputError } from "@/lib/generations";
import { authOf } from "./accounts";
import { createPlaylist, listPlaylists, YouTubeError, type Playlist } from "./youtube";

// A connected YouTube channel's playlists, for the Posts tab's playlist picker.

async function channel(user: User, accountId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) throw new InputError("Account not found");
  const [a] = await db()
    .select()
    .from(schema.socialAccounts)
    .where(and(eq(schema.socialAccounts.id, accountId), eq(schema.socialAccounts.userId, user.id), eq(schema.socialAccounts.platform, "youtube")));
  if (!a) throw new InputError("YouTube channel not found");
  if (a.needsReconnect) throw new InputError(`Connect ${a.name} again in Settings first`);
  return { account: a, auth: await authOf(a) };
}

/** YouTube's refusals as one sentence for the person. */
function said(e: unknown): never {
  if (e instanceof YouTubeError) throw new InputError(e.badToken ? "The YouTube sign-in stopped working: connect it again in Settings" : `YouTube said: ${e.message}`);
  throw e;
}

export async function youtubePlaylists(user: User, accountId: string): Promise<Playlist[]> {
  const { auth } = await channel(user, accountId);
  return listPlaylists(auth).catch(said);
}

export async function newYoutubePlaylist(user: User, accountId: string, rawTitle: unknown, rawPrivacy: unknown): Promise<Playlist> {
  const title = typeof rawTitle === "string" ? rawTitle.trim() : "";
  if (!title) throw new InputError("Give the playlist a name");
  if (title.length > 150) throw new InputError("Keep the name under 150 characters");
  if (/[<>]/.test(title)) throw new InputError("YouTube doesn't take < or > in a playlist name");
  const privacy = rawPrivacy === "unlisted" || rawPrivacy === "private" ? rawPrivacy : "public";
  const { auth } = await channel(user, accountId);
  return createPlaylist(auth, title, privacy).catch(said);
}

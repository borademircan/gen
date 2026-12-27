"use client";

import { useEffect, useState } from "react";
import { Field, Select } from "@/components/ui";

type Playlist = { id: string; title: string; count: number; privacy: string };
const NEW = "__new__";

/**
 * The YouTube playlist a video goes into once it's public: the channel's own playlists, none, or a
 * new one (named here, made on YouTube right away). Loaded again when the channel changes.
 */
export function PlaylistPicker({ accountId, value, onChange }: { accountId: string | undefined; value: string; onChange: (id: string) => void }) {
  const [lists, setLists] = useState<Playlist[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let live = true;
    fetch(`/api/social/playlists?accountId=${encodeURIComponent(accountId)}`, { cache: "no-store" })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as { playlists?: Playlist[]; error?: string };
        if (!live) return;
        if (!r.ok) {
          setLists([]);
          setError(data.error ?? "Couldn't load the playlists");
          return;
        }
        setLists(data.playlists ?? []);
        setError(null);
      })
      .catch(() => live && (setLists([]), setError("Couldn't load the playlists")));
    return () => {
      live = false;
    };
  }, [accountId]);

  async function create() {
    const title = window.prompt("Name of the new playlist (made public on your channel):")?.trim();
    if (!title || !accountId) return;
    setBusy(true);
    const res = await fetch("/api/social/playlists", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId, title }) }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { playlist?: Playlist; error?: string } | undefined;
    setBusy(false);
    if (!res?.ok || !data?.playlist) return setError(data?.error ?? "Couldn't make the playlist");
    setLists((l) => [data.playlist!, ...(l ?? [])]);
    setError(null);
    onChange(data.playlist.id);
  }

  // A playlist chosen before that's no longer on the channel still shows, so it isn't dropped silently.
  const known = !value || lists?.some((l) => l.id === value);
  return (
    <Field label="Playlist">
      <Select
        value={value}
        disabled={!lists || busy}
        onChange={(e) => (e.target.value === NEW ? void create() : onChange(e.target.value))}
        aria-describedby={error ? "playlist-error" : undefined}
      >
        <option value="">{lists ? "No playlist" : "Loading playlists…"}</option>
        {!known && <option value={value}>The playlist chosen before</option>}
        {lists?.map((l) => (
          <option key={l.id} value={l.id}>
            {l.title} ({l.count}
            {l.privacy && l.privacy !== "public" ? `, ${l.privacy}` : ""})
          </option>
        ))}
        {lists && <option value={NEW}>+ New playlist…</option>}
      </Select>
      {error && (
        <span id="playlist-error" className="text-caption text-danger">
          {error}
        </span>
      )}
    </Field>
  );
}

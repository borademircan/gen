import "server-only";
import nodemailer from "nodemailer";
import { openverseToken } from "@/lib/effects";
import { env } from "@/lib/env";
import { YOUTUBE_APP, type SecretName } from "@/lib/secrets";
import type { CheckResult } from "@/lib/setup";

// One free, read-only call per provider, to tell a working key from a refused one before saving it.
// Every provider here answers a made-up key with HTTP 401 (checked 2026-12-08). Anything other than
// a clear yes or a clear no is reported as "couldn't confirm", and the key is still saved.

const TIMEOUT_MS = 15_000;

type Probe = { url: string; init?: RequestInit; name: string; works: (res: Response, body: unknown) => string | null };

async function probe(p: Probe): Promise<CheckResult> {
  let res: Response;
  try {
    res = await fetch(p.url, { ...p.init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    const cause = (e as { cause?: { code?: string; message?: string } })?.cause;
    const why = cause?.code ?? cause?.message ?? (e instanceof Error ? e.message : String(e));
    return { ok: null, message: `Couldn't reach ${p.name} to test the key (${why}). Saved anyway.` };
  }
  const body = await res.json().catch(() => null);
  // sunoapi.org answers HTTP 200 with the real status in the body.
  const code = (body as { code?: number } | null)?.code;
  if (res.status === 401 || res.status === 403 || code === 401) return { ok: false, message: `${p.name} refused this key.` };
  const yes = p.works(res, body);
  if (yes) return { ok: true, message: yes };
  return { ok: null, message: `${p.name} answered HTTP ${res.status}, so the key couldn't be confirmed. Saved anyway.` };
}

const ZERO_ID = "00000000-0000-0000-0000-000000000000";

export async function checkKey(name: SecretName, value: string): Promise<CheckResult> {
  const v = value.trim();
  switch (name) {
    case "FAL_KEY":
      // Status of a request that doesn't exist: 401 for a bad key, 404 (not found) for a good one.
      return probe({
        name: "fal",
        url: `https://queue.fal.run/fal-ai/fast-sdxl/requests/${ZERO_ID}/status`,
        init: { headers: { authorization: `Key ${v}` } },
        works: (res) => (res.status === 404 || res.ok ? "fal accepted the key." : null),
      });
    case "BYTEPLUS_API_KEY":
      // A chat request for a model that doesn't exist: refused before any model runs, so it's free.
      return probe({
        name: "BytePlus",
        url: `${env().BYTEPLUS_BASE_URL.replace(/\/$/, "")}/chat/completions`,
        init: {
          method: "POST",
          headers: { authorization: `Bearer ${v}`, "content-type": "application/json" },
          body: JSON.stringify({ model: "gen-key-check", messages: [{ role: "user", content: "hi" }], max_tokens: 1 }),
        },
        works: (res) => ([400, 404].includes(res.status) || res.ok ? "BytePlus accepted the key." : null),
      });
    case "ELEVENLABS_API_KEY":
      return probe({
        name: "ElevenLabs",
        url: `${env().ELEVENLABS_BASE_URL.replace(/\/$/, "")}/v1/models`,
        init: { headers: { "xi-api-key": v } },
        works: (res) => (res.ok ? "ElevenLabs accepted the key." : null),
      });
    case "SUNO_API_KEY":
      return probe({
        name: "sunoapi.org",
        url: `${env().SUNO_BASE_URL.replace(/\/$/, "")}/api/v1/generate/credit`,
        init: { headers: { authorization: `Bearer ${v}`, "content-type": "application/json" } },
        works: (_res, body) => {
          const b = body as { code?: number; data?: unknown } | null;
          if (b?.code !== 200) return null;
          return typeof b.data === "number" ? `sunoapi.org accepted the key: ${b.data} credits left (about $${(b.data * 0.005).toFixed(2)}).` : "sunoapi.org accepted the key.";
        },
      });
    case "REPLICATE_API_TOKEN":
      return probe({
        name: "Replicate",
        url: "https://api.replicate.com/v1/account",
        init: { headers: { authorization: `Bearer ${v}` } },
        works: (res, body) => {
          if (!res.ok) return null;
          const user = (body as { username?: string } | null)?.username;
          return `Replicate accepted the token${user ? ` (account ${user})` : ""}.`;
        },
      });
    case "CIVITAI_API_TOKEN":
      return probe({
        name: "Civitai",
        url: "https://civitai.com/api/v1/me",
        init: { headers: { authorization: `Bearer ${v}` } },
        works: (res) => (res.ok ? "Civitai accepted the key." : null),
      });
    case "PEXELS_API_KEY":
      return probe({
        name: "Pexels",
        url: "https://api.pexels.com/v1/curated?per_page=1",
        init: { headers: { authorization: v } },
        works: (res) => (res.ok ? "Pexels accepted the key." : null),
      });
    case "OPENVERSE_KEY": {
      if (!v.includes(":")) return { ok: false, message: "Paste both parts with a colon between them: client_id:client_secret." };
      const res = await openverseToken(v).catch(() => null);
      if (!res) return { ok: null, message: "Couldn't reach Openverse to test the key. Saved anyway." };
      if (res.ok) return { ok: true, message: "Openverse accepted the key." };
      if (res.status === 400 || res.status === 401) return { ok: false, message: "Openverse refused this key." };
      return { ok: null, message: `Openverse answered HTTP ${res.status}, so the key couldn't be confirmed. Saved anyway.` };
    }
    case "FACEBOOK_APP": {
      if (!/^\d+:\w+(:\d+)?$/.test(v)) return { ok: false, message: "Paste the app ID and the app secret with a colon between them: id:secret, or id:secret:configuration." };
      const [id, appSecret] = v.split(":");
      // The app's own token: Facebook answers 400 when the ID or the secret is wrong.
      const res = await fetch(`https://graph.facebook.com/oauth/access_token?${new URLSearchParams({ client_id: id, client_secret: appSecret, grant_type: "client_credentials" })}`, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
      if (!res) return { ok: null, message: "Couldn't reach Facebook to test the key. Saved anyway." };
      if (res.ok) return { ok: true, message: "Facebook accepted the app ID and secret." };
      if (res.status === 400 || res.status === 401) return { ok: false, message: "Facebook refused this app ID and secret." };
      return { ok: null, message: `Facebook answered HTTP ${res.status}, so the key couldn't be confirmed. Saved anyway.` };
    }
    case "LINKEDIN_APP":
      if (!/^\w+:[^:]+$/.test(v)) return { ok: false, message: "Paste the Client ID and the Client Secret with a colon between them: id:secret." };
      return { ok: null, message: "Saved. LinkedIn has no way to test it on its own: connecting your profile will." };
    case "YOUTUBE_APP":
      if (!YOUTUBE_APP.test(v)) return { ok: false, message: "Paste the client ID (it ends in .apps.googleusercontent.com) and the client secret with a colon between them: id:secret." };
      return { ok: null, message: "Saved. Google has no way to test it on its own: connecting your channel will." };
    case "TIKTOK_APP":
      if (!/^\w+:\w+$/.test(v)) return { ok: false, message: "Paste the App ID and the Secret with a colon between them: id:secret." };
      return { ok: null, message: "Saved. TikTok has no way to test it on its own: connecting your account will." };
    case "INSTAGRAM_APP":
      if (!/^\d+:\w+(:\d+)?$/.test(v)) return { ok: false, message: "Paste the app ID, secret and configuration ID with colons between them: id:secret:configuration." };
      return { ok: null, message: "Saved. Instagram has no way to test it on its own: connecting your account will." };
    case "SMTP_URL":
      try {
        await nodemailer.createTransport(v).verify();
        return { ok: true, message: "The mail server accepted the sign-in." };
      } catch (e) {
        return { ok: false, message: `The mail server said: ${e instanceof Error ? e.message : String(e)}` };
      }
    case "CLAUDE_CODE_OAUTH_TOKEN":
      // Tested with a real Claude call in the wizard's Claude step (testClaude).
      return { ok: null, message: "Saved." };
  }
}

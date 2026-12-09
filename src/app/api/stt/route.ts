import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { STT_MAX_BYTES, SttUnavailableError, transcribe } from "@/lib/stt";

// POST /api/stt: dictation, transcribed on this server (services/stt).
// Body: the raw recording (not multipart), Content-Type = its mime, e.g.
//   fetch("/api/stt", { method: "POST", body: blob, headers: { "Content-Type": blob.type } })
// Any format ffmpeg reads works (audio/webm;codecs=opus, audio/mp4, audio/wav, ...).
// Limits: 25 MB and 10 minutes.
// 200 { text, seconds } · 400 { error } unreadable/empty/too long · 401 not signed in
// 413 { error } over 25 MB · 503 { error } dictation not set up (STT_URL unset or service down).
// Neither the audio nor the text is logged.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > STT_MAX_BYTES) return NextResponse.json({ error: "Recording is larger than 25 MB" }, { status: 413 });
  const audio = await req.arrayBuffer().catch(() => null);
  if (!audio || audio.byteLength === 0) return NextResponse.json({ error: "No audio" }, { status: 400 });
  if (audio.byteLength > STT_MAX_BYTES) return NextResponse.json({ error: "Recording is larger than 25 MB" }, { status: 413 });

  try {
    const result = await transcribe(audio, req.headers.get("content-type") ?? "");
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof SttUnavailableError) return NextResponse.json({ error: e.message }, { status: 503 });
    return errorResponse(e);
  }
}

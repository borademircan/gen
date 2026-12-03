// Audio helpers: identify WAV/MP3 by their bytes and read how long they play.
// Neither fal's Kokoro nor ElevenLabs returns a duration, and the talking-video cost depends on it.

export type AudioKind = { ext: "wav" | "mp3"; contentType: "audio/wav" | "audio/mpeg" };

export function sniffAudio(buf: Buffer): AudioKind | null {
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") {
    return { ext: "wav", contentType: "audio/wav" };
  }
  if (buf.length >= 3 && buf.toString("ascii", 0, 3) === "ID3") return { ext: "mp3", contentType: "audio/mpeg" };
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return { ext: "mp3", contentType: "audio/mpeg" };
  return null;
}

/** Seconds of audio, or null if the file can't be read. MP3 assumes a constant bitrate. */
export function audioDurationSeconds(buf: Buffer, contentType: string): number | null {
  try {
    if (contentType.includes("wav")) return wavDuration(buf);
    if (contentType.includes("mpeg") || contentType.includes("mp3")) return mp3Duration(buf);
  } catch {
    // truncated or unusual file
  }
  return null;
}

function wavDuration(buf: Buffer): number | null {
  let byteRate = 0;
  let i = 12;
  while (i + 8 <= buf.length) {
    const id = buf.toString("ascii", i, i + 4);
    const size = buf.readUInt32LE(i + 4);
    if (id === "fmt ") byteRate = buf.readUInt32LE(i + 16);
    if (id === "data") return byteRate > 0 ? Math.min(size, buf.length - i - 8) / byteRate : null;
    i += 8 + size + (size % 2);
  }
  return null;
}

// MPEG-1 Layer III bitrates (kbps) and sample rates; MPEG-2/2.5 Layer III tables after them.
const MPEG1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MPEG2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

function mp3Duration(buf: Buffer): number | null {
  let i = 0;
  if (buf.toString("ascii", 0, 3) === "ID3") {
    // ID3v2 size is a 28-bit "syncsafe" integer.
    const size = (buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9];
    i = 10 + size;
  }
  for (; i + 4 <= buf.length; i++) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (buf[i + 1] >> 3) & 0x03; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
    const layer = (buf[i + 1] >> 1) & 0x03; // 1 = Layer III
    const bitrateIdx = (buf[i + 2] >> 4) & 0x0f;
    if (layer !== 1 || version === 1 || bitrateIdx === 0 || bitrateIdx === 15) continue;
    const srIdx = (buf[i + 2] >> 2) & 0x03;
    if (srIdx === 3) continue;
    const sampleRate = [[11025, 12000, 8000], [], [22050, 24000, 16000], [44100, 48000, 32000]][version][srIdx];
    // Encoders often start with a "Xing"/"Info" frame holding the exact frame count; use it when present.
    const head = buf.subarray(i, Math.min(buf.length, i + 200));
    const tagAt = Math.max(head.indexOf("Xing"), head.indexOf("Info"));
    if (tagAt >= 0 && head.length >= tagAt + 12 && (head.readUInt32BE(tagAt + 4) & 0x1) === 1) {
      const frames = head.readUInt32BE(tagAt + 8);
      const samplesPerFrame = version === 3 ? 1152 : 576;
      return (frames * samplesPerFrame) / sampleRate;
    }
    const kbps = (version === 3 ? MPEG1_L3 : MPEG2_L3)[bitrateIdx];
    return ((buf.length - i) * 8) / (kbps * 1000);
  }
  return null;
}

/** A mono 16 kHz WAV of near-silence, for the mock voice. */
export function silentWav(seconds: number): Buffer {
  const rate = 16000;
  const samples = Math.max(1, Math.round(seconds * rate));
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16); // fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(samples * 2, 40);
  return buf;
}

/** Rough spoken length of a script: ~14 characters a second at normal pace. */
export function estimateSpeechSeconds(text: string, speed = 1): number {
  return Math.max(1, Math.ceil(text.trim().length / 14 / speed));
}

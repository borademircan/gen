import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { InputError } from "@/lib/generations";
import { lookupLoraLink, searchLoras } from "@/lib/loras";
import { refreshSecrets } from "@/lib/secrets";

// The canvas's LoRA node:
//   ?source=civitai|huggingface&q=<words>&cursor=<next> → { items, next }  (FLUX.1 dev LoRAs)
//   ?url=<pasted link>                                   → { item }
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const p = new URL(req.url).searchParams;
  try {
    await refreshSecrets(); // a Civitai key saved on the Keys page
    const url = p.get("url");
    if (url) return NextResponse.json({ item: await lookupLoraLink(url) });
    const source = p.get("source") === "huggingface" ? "huggingface" : "civitai";
    return NextResponse.json(await searchLoras(source, p.get("q") ?? "", p.get("cursor")));
  } catch (e) {
    if (e instanceof InputError) return errorResponse(e);
    // Civitai and Hugging Face are sometimes slow or down; say so rather than "Something went wrong".
    console.error("[loras] lookup failed", e);
    return NextResponse.json({ error: "Couldn't reach the LoRA site. Try again in a moment." }, { status: 502 });
  }
}

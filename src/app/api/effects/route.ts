import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { importEffect, searchEffects } from "@/lib/effects";

// GET ?q=…&page=n: search sound effects. Returns { items, more }.
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json(await searchEffects(Object.fromEntries(new URL(req.url).searchParams)));
  } catch (e) {
    return errorResponse(e);
  }
}

// POST { id }: copy that sound effect into the library. Returns { item } (a Studio sound item).
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
    return NextResponse.json({ item: await importEffect(user, body?.id) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}

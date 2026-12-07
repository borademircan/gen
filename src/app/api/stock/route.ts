import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { importStock, searchStock } from "@/lib/stock";

// GET ?kind=photo|video&q=…&page=n&orientation=…: search Pexels. Returns { items, more }.
export async function GET(req: Request) {
  if (!(await getCurrentUser())) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json(await searchStock(Object.fromEntries(new URL(req.url).searchParams)));
  } catch (e) {
    return errorResponse(e);
  }
}

// POST { kind, id }: copy that Pexels photo or video into the library. Returns { item } (a Studio media item).
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    return NextResponse.json({ item: await importStock(user, await req.json().catch(() => null)) }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}

import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { addToCompare, listCompare, removeFromCompare } from "@/lib/compare";

// The signed-in person's compare list. GET lists it; POST adds { assetIds, generationIds, labels };
// DELETE takes out { assetIds, generationIds } or everything with { all: true }.

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ items: await listCompare(user) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await addToCompare(user, await req.json().catch(() => null));
    return NextResponse.json({ items: await listCompare(user) });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  try {
    await removeFromCompare(user, await req.json().catch(() => null));
    return NextResponse.json({ items: await listCompare(user) });
  } catch (e) {
    return errorResponse(e);
  }
}

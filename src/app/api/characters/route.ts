import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-errors";
import { getCurrentUser } from "@/lib/auth";
import { createCharacter } from "@/lib/characters";

// Multipart: name, description, consent ("yes"), photos (3–10 files).
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Send the form as multipart data" }, { status: 400 });
  const files = form.getAll("photos").filter((f): f is File => f instanceof File);
  try {
    const character = await createCharacter(
      user,
      { name: form.get("name") ?? "", description: form.get("description") ?? "", consent: form.get("consent") === "yes" },
      files,
    );
    return NextResponse.json({ character: { id: character.id, name: character.name } }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}

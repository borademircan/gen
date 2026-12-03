import { NextResponse } from "next/server";
import { InputError } from "@/lib/generations";

/** Maps known errors to JSON responses: 400 bad input, 500 otherwise. */
export function errorResponse(e: unknown) {
  if (e instanceof InputError) return NextResponse.json({ error: e.message }, { status: 400 });
  console.error("[api] request failed", e);
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}

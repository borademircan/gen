import "server-only";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";

/** Back to the posting accounts on the Keys page with a message (its address comes from APP_URL: behind a proxy, the request's is internal). */
export const backToKeys = (params: Record<string, string>) => NextResponse.redirect(`${env().APP_URL.replace(/\/$/, "")}/keys?${new URLSearchParams({ tab: "accounts", ...params })}#posting`);

"use client";

import { useActionState } from "react";
import { requestLink, type LoginState } from "./actions";

export function LoginForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(requestLink, { status: "idle" });

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <form action={action} className="w-full max-w-sm space-y-4 rounded-xl border border-white/10 bg-white/5 p-6">
        <div>
          <h1 className="text-xl font-semibold">Gen</h1>
          <p className="text-sm text-white/60">Sign in with your account email.</p>
        </div>
        {next && <input type="hidden" name="next" value={next} />}
        <input
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 outline-none focus:border-white/40"
        />
        <button
          disabled={pending}
          className="w-full rounded-lg bg-white px-3 py-2 font-medium text-black disabled:opacity-50"
        >
          {pending ? "Sending…" : "Email me a sign-in link"}
        </button>
        {state.message && (
          <p role="status" className={state.status === "error" ? "text-sm text-red-400" : "text-sm text-emerald-400"}>
            {state.message}
          </p>
        )}
      </form>
    </main>
  );
}

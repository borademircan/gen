"use client";

import { useActionState } from "react";
import { Button, cn, fieldClass, AppIcon } from "@/components/ui";
import { requestLink, type LoginState } from "./actions";

export function LoginForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(requestLink, { status: "idle" });

  return (
    <main className="bg-aurora flex flex-1 items-center justify-center p-6">
      <form action={action} className="glass-3 w-full max-w-sm space-y-5 rounded-panel p-7">
        <div className="space-y-4">
          <AppIcon className="size-12" />
          <div className="space-y-1">
            <h1 className="text-headline font-semibold text-ink">Gen</h1>
            <p className="text-body text-ink-muted">Sign in with your account email.</p>
          </div>
        </div>
        {next && <input type="hidden" name="next" value={next} />}
        <input
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          className={cn(fieldClass, "h-11")}
        />
        <Button type="submit" variant="flare" size="lg" icon="right" busy={pending} disabled={pending} className="w-full">
          {pending ? "Sending…" : "Email me a sign-in link"}
        </Button>
        {state.message && (
          <p role="status" className={state.status === "error" ? "text-body text-danger" : "text-body text-success"}>
            {state.message}
          </p>
        )}
      </form>
    </main>
  );
}

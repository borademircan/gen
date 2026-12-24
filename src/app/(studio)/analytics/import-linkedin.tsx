"use client";

import { useActionState, useRef } from "react";
import { Button } from "@/components/ui";
import { importLinkedInAction, type ImportState } from "./actions";

/** Takes the .xlsx from LinkedIn's Export button. It's sent as soon as it's picked. */
export function ImportLinkedIn() {
  const [state, action, pending] = useActionState<ImportState, FormData>(importLinkedInAction, {});
  const input = useRef<HTMLInputElement>(null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input ref={input} type="file" name="file" accept=".xlsx" aria-label="LinkedIn's export file" className="sr-only" tabIndex={-1} onChange={(e) => e.target.files?.length && e.target.form?.requestSubmit()} />
      <Button type="button" size="sm" variant="glass" icon="upload" busy={pending} onClick={() => input.current?.click()}>
        Import
      </Button>
      <span role="status" className={state.error ? "text-caption text-danger" : "text-caption text-ink-muted"}>
        {state.error ?? state.ok}
      </span>
    </form>
  );
}

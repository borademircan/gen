"use client";

import { useFormStatus } from "react-dom";
import { Spinner, buttonClass } from "@/components/ui";

/** A form's submit button that says what's happening while the server works (tests take seconds). */
export function SubmitButton({ children, pendingText, className }: { children: React.ReactNode; pendingText: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending || undefined} className={className ?? buttonClass({ variant: "primary" })}>
      {pending && <Spinner className="size-4" />}
      {pending ? pendingText : children}
    </button>
  );
}

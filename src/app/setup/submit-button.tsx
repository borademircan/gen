"use client";

import { useFormStatus } from "react-dom";

/** A form's submit button that says what's happening while the server works (tests take seconds). */
export function SubmitButton({ children, pendingText, className }: { children: React.ReactNode; pendingText: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button disabled={pending} className={className ?? "rounded-md bg-white px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50"}>
      {pending ? pendingText : children}
    </button>
  );
}

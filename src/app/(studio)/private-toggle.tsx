"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon, IconButton, type ButtonSize, type ButtonVariant, type TipPos } from "@/components/ui";
import type { PrivateKind } from "@/lib/private-shared";

/** Makes one item private to you, or not private any more, then runs `onMoved` (if given) and refreshes the page. */
export function PrivateToggle({
  kind,
  id,
  isPrivate,
  size,
  tip = "bottom",
  variant,
  onMoved,
}: {
  kind: PrivateKind;
  id: string;
  isPrivate: boolean;
  size?: ButtonSize;
  tip?: TipPos;
  variant?: ButtonVariant;
  onMoved?: (isPrivate: boolean) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    const res = await fetch("/api/private", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items: [{ kind, id }], private: !isPrivate }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      onMoved?.(!isPrivate);
      return router.refresh();
    }
    const body = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    window.alert(body?.error ?? "Couldn't move it. Try again.");
  }

  return (
    <IconButton
      icon={isPrivate ? "library" : "lock"}
      label={busy ? "Moving…" : isPrivate ? "Move out of private" : "Move to private"}
      tip={tip}
      variant={variant}
      size={size}
      busy={busy}
      disabled={busy}
      onClick={toggle}
    />
  );
}

/** A small lock before a private item's name. */
export function PrivateMark() {
  return (
    <span role="img" aria-label="Private" title="Private: only you see it" className="mr-1.5 inline-block align-[-2px]">
      <Icon name="lock" className="size-3.5" />
    </span>
  );
}

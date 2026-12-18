"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";

/** Makes a skill with one empty-ish step and opens it to edit. */
export function NewSkillButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    const res = await fetch("/api/skills", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "New skill", steps: [{ text: "Describe the first step.", check: "none" }] }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { skill?: { id: string }; error?: string } | undefined;
    setBusy(false);
    if (!data?.skill) return alert(data?.error ?? "Couldn't make a skill. Try again.");
    router.push(`/skills/${data.skill.id}`);
  }
  return (
    <Button variant="primary" size="sm" icon="plus" busy={busy} onClick={() => void create()}>
      New skill
    </Button>
  );
}

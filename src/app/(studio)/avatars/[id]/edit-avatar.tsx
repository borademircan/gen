"use client";

import { useState, type ComponentProps } from "react";
import { NewAvatarForm, type EditableAvatar } from "../new-avatar-form";

/** "Edit avatar" button; opens the avatar form, filled in, below the header. */
export function EditAvatar({ avatar, ...lists }: { avatar: EditableAvatar } & Pick<ComponentProps<typeof NewAvatarForm>, "portraits" | "voiceModels">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="rounded-md border border-white/20 px-3 py-1.5 text-sm hover:bg-white/10">
        {open ? "Close editor" : "Edit avatar"}
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/70 p-4 pt-[8vh]" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="w-full max-w-xl rounded-xl bg-neutral-950">
            <NewAvatarForm {...lists} avatar={avatar} onDone={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}

"use client";

import { useState, type ComponentProps } from "react";
import { IconButton } from "@/components/ui";
import { NewAvatarForm, type EditableAvatar } from "../new-avatar-form";

/** "Edit avatar" button; opens the avatar form, filled in, below the header. */
export function EditAvatar({ avatar, ...lists }: { avatar: EditableAvatar } & Pick<ComponentProps<typeof NewAvatarForm>, "portraits" | "voiceModels">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton icon="edit" label={open ? "Close editor" : "Edit avatar"} onClick={() => setOpen((o) => !o)} aria-expanded={open} />
      {open && (
        <div
          className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-canvas/70 p-4 pt-[8vh] backdrop-blur-sm"
          onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div className="w-full max-w-xl rounded-card shadow-float">
            <NewAvatarForm {...lists} avatar={avatar} onDone={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}

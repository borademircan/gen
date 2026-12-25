"use client";

import { useCallback, useState } from "react";
import { Button, buttonClass, IconButton } from "@/components/ui";
import { Modal } from "@/components/ui/overlay";
import { SubmitButton } from "../../setup/submit-button";
import { disconnectAccountAction } from "./actions";

/** Forgets a connected account, after asking: its scheduled posts go with it. */
export function DisconnectAccount({ id, name }: { id: string; name: string }) {
  const [asking, setAsking] = useState(false);
  const close = useCallback(() => setAsking(false), []);
  return (
    <>
      <IconButton icon="trash" label={`Disconnect ${name}`} variant="ghost" size="sm" tip="end" onClick={() => setAsking(true)} />
      <Modal
        open={asking}
        onClose={close}
        size="sm"
        title={`Disconnect ${name}?`}
        description="Gen forgets its sign-in, and posts scheduled on it are cancelled. Posts that already went out stay."
        actions={
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <form action={disconnectAccountAction}>
              <input type="hidden" name="id" value={id} />
              <SubmitButton pendingText="Disconnecting…" className={buttonClass({ variant: "danger" })}>
                Disconnect
              </SubmitButton>
            </form>
          </>
        }
      />
    </>
  );
}

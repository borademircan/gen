"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "./button";
import type { Tone } from "./chip";
import { cn } from "./cn";
import { Icon, type IconName } from "./icon";

/** Opens a native <dialog> as a modal while `open` is true; Esc and a backdrop click call onClose. */
function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const handle = () => onClose();
    d.addEventListener("close", handle);
    return () => d.removeEventListener("close", handle);
  }, [onClose]);
  const onBackdrop = (e: React.MouseEvent<HTMLDialogElement>) => {
    if (e.target === e.currentTarget) onClose();
  };
  return { ref, onBackdrop };
}

/** A centred dialog: a title, a body and a row of actions. */
export function Modal({
  open,
  onClose,
  title,
  description,
  actions,
  size = "md",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  size?: "sm" | "md" | "lg";
  children?: ReactNode;
}) {
  const { ref, onBackdrop } = useDialog(open, onClose);
  const width = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-3xl" }[size];
  return (
    <dialog ref={ref} onClick={onBackdrop} className={cn("ui-dialog glass-3 m-auto w-[calc(100%-2rem)] rounded-panel p-0 text-ink open:animate-rise", width)}>
      <div className="flex items-start justify-between gap-4 px-6 pt-6">
        <div className="min-w-0 space-y-1">
          <h2 className="text-title font-semibold">{title}</h2>
          {description && <p className="text-body text-ink-muted">{description}</p>}
        </div>
        <IconButton icon="x" label="Close" variant="ghost" size="sm" onClick={onClose} />
      </div>
      {children && <div className="px-6 pt-4">{children}</div>}
      {actions ? <div className="flex justify-end gap-2 px-6 pt-5 pb-6">{actions}</div> : <div className="pb-6" />}
    </dialog>
  );
}

/** A panel that slides in from the right edge (details, settings) or up from the bottom (mobile). */
export function Sheet({
  open,
  onClose,
  title,
  side = "right",
  actions,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  side?: "right" | "bottom";
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const { ref, onBackdrop } = useDialog(open, onClose);
  const place =
    side === "right"
      ? "my-0 mr-0 ml-auto h-dvh max-h-none w-full max-w-md rounded-l-panel"
      : "mx-auto mt-auto mb-0 w-full max-w-2xl max-h-[85dvh] rounded-t-panel";
  return (
    <dialog ref={ref} onClick={onBackdrop} className={cn("ui-dialog glass-3 flex-col p-0 text-ink open:flex open:animate-rise", place)}>
      <div className="flex items-center justify-between gap-4 border-b border-line px-6 py-4">
        <h2 className="text-lead font-semibold">{title}</h2>
        <IconButton icon="x" label="Close" variant="ghost" size="sm" onClick={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
      {actions && <div className="flex justify-end gap-2 border-t border-line px-6 py-4">{actions}</div>}
    </dialog>
  );
}

// ---------- Toasts ----------

type ToastTone = Extract<Tone, "neutral" | "success" | "danger" | "warning" | "info">;
type ToastItem = { id: number; tone: ToastTone; title: ReactNode; body?: ReactNode };

const ICON: Record<ToastTone, IconName> = { neutral: "bell", success: "check", danger: "warning", warning: "warning", info: "info" };
const TINT: Record<ToastTone, string> = {
  neutral: "text-ink-soft bg-white/8",
  success: "text-success bg-success-soft",
  danger: "text-danger bg-danger-soft",
  warning: "text-warning bg-warning-soft",
  info: "text-info bg-info-soft",
};

/** One toast's look, also used on its own (the style guide, job alerts). */
export function ToastView({ tone = "neutral", title, body, onClose }: { tone?: ToastTone; title: ReactNode; body?: ReactNode; onClose?: () => void }) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className="glass-3 pointer-events-auto flex w-80 max-w-[calc(100vw-2rem)] animate-rise items-start gap-3 rounded-card p-3.5">
      <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", TINT[tone])}>
        <Icon name={ICON[tone]} className="size-4" />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-body font-medium text-ink">{title}</p>
        {body && <p className="mt-0.5 text-caption text-ink-muted">{body}</p>}
      </div>
      {onClose && <IconButton icon="x" label="Dismiss" variant="ghost" size="sm" tip="end" onClick={onClose} />}
    </div>
  );
}

const ToastContext = createContext<((t: Omit<ToastItem, "id"> & { ms?: number }) => void) | null>(null);

/** Hosts toasts in the bottom-right corner. Wrap a subtree, then call useToast() inside it. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback(
    ({ ms = 5000, ...t }: Omit<ToastItem, "id"> & { ms?: number }) => {
      const id = next.current++;
      setItems((xs) => [...xs.slice(-3), { id, ...t }]);
      if (ms > 0) window.setTimeout(() => dismiss(id), ms);
    },
    [dismiss],
  );
  return (
    <ToastContext.Provider value={push}>
      {children}
      {/* Sits above the Assistant button, which owns the bottom-right corner. */}
      <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-20 z-[70] flex flex-col items-end gap-2">
        {items.map((t) => (
          <ToastView key={t.id} tone={t.tone} title={t.title} body={t.body} onClose={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const push = useContext(ToastContext);
  if (!push) throw new Error("useToast needs a ToastProvider above it");
  return push;
}

import type { CSSProperties, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cn } from "./cn";
import { Icon, type IconName } from "./icon";

/** The look shared by inputs, selects and textareas, for raw elements that can't use the components. */
export const fieldClass =
  "w-full rounded-control border border-line-strong bg-surface-1/80 px-3 text-body text-ink placeholder:text-ink-faint outline-none transition-[border-color,box-shadow] duration-(--dur-fast) hover:border-white/20 focus:border-line-focus focus:shadow-[0_0_0_3px_rgb(155_107_255_/_0.18)] disabled:opacity-50 aria-invalid:border-danger/60";

/** A label above a control, with an optional hint below and an error in red. */
export function Field({
  label,
  hint,
  error,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="text-caption font-medium text-ink-muted">{label}</span>
      {children}
      {error ? (
        <span role="alert" className="text-caption text-danger">
          {error}
        </span>
      ) : hint ? (
        <span className="text-caption text-ink-faint">{hint}</span>
      ) : null}
    </label>
  );
}

/** A text input. `icon` puts a glyph at the start (search boxes); `pill` rounds it fully. */
export function Input({ icon, pill, className, ...rest }: { icon?: IconName; pill?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  const input = <input className={cn(fieldClass, "h-10", icon && "pl-10", pill && "rounded-full", className)} {...rest} />;
  if (!icon) return input;
  return (
    <span className="relative flex w-full items-center">
      <Icon name={icon} className="pointer-events-none absolute left-3.5 size-4 text-ink-muted" />
      {input}
    </span>
  );
}

/** A native select with the kit's chevron. */
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cn("relative flex min-w-0 items-center", className)}>
      <select className={cn(fieldClass, "h-10 cursor-pointer appearance-none pr-9")} {...rest}>
        {children}
      </select>
      <Icon name="chevronDown" className="pointer-events-none absolute right-3 size-4 text-ink-muted" />
    </span>
  );
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(fieldClass, "min-h-20 resize-y py-2.5 leading-relaxed", className)} {...rest} />;
}

/** A range slider whose track fills up to the thumb. */
export function Slider({ className, style, value, min = 0, max = 100, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  const lo = Number(min);
  const hi = Number(max);
  const fill = hi > lo ? ((Number(value ?? lo) - lo) / (hi - lo)) * 100 : 0;
  return (
    <input
      type="range"
      value={value}
      min={min}
      max={max}
      style={{ ...style, "--fill": `${fill}%` } as CSSProperties}
      className={cn("range w-full", className)}
      {...rest}
    />
  );
}

/** An on/off switch. `label` is written beside it, or only read out when `hideLabel` is set. */
export function Switch({ on, onChange, label, hideLabel, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; hideLabel?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={hideLabel ? label : undefined}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="flex shrink-0 items-center gap-2.5 text-body text-ink-soft hover:text-ink disabled:opacity-40"
    >
      <span className={cn("relative h-5 w-9 rounded-full transition-colors duration-(--dur-fast)", on ? "bg-accent" : "bg-surface-4")}>
        <span className={cn("absolute top-0.5 size-4 rounded-full bg-ink shadow-card transition-[left] duration-(--dur-fast)", on ? "left-[18px]" : "left-0.5")} />
      </span>
      {!hideLabel && label}
    </button>
  );
}

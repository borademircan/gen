import type { ButtonHTMLAttributes, ReactNode } from "react";
import { IconButton, type TipPos } from "./button";
import { cn } from "./cn";
import type { IconName } from "./icon";
import { Thumb } from "./media";

/**
 * A floating glass bar. `position`: "fixed" pins it to the bottom centre of the screen, "sticky"
 * keeps it at the bottom of its scroll area, "static" leaves it in the flow.
 */
export function Dock({
  position = "static",
  vertical,
  className,
  children,
}: {
  position?: "fixed" | "sticky" | "static";
  vertical?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const place = {
    fixed: "fixed bottom-5 left-1/2 z-40 -translate-x-1/2",
    sticky: "sticky bottom-5 z-30 mx-auto",
    static: "",
  }[position];
  return (
    <div role="toolbar" aria-orientation={vertical ? "vertical" : "horizontal"} className={cn("glass-3 flex w-fit items-center gap-1 rounded-full p-1.5", vertical && "flex-col", place, className)}>
      {children}
    </div>
  );
}

/** An icon button inside a Dock. The active one turns solid white. */
export function DockItem({ icon, label, active, tip, ...rest }: { icon: IconName; label: string; active?: boolean; tip?: TipPos } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <IconButton icon={icon} label={label} tip={tip} aria-pressed={active} variant={active ? "primary" : "ghost"} size="lg" {...rest} />;
}

export function DockDivider({ vertical }: { vertical?: boolean }) {
  return <span aria-hidden="true" className={cn("shrink-0 bg-line-strong", vertical ? "mx-1 h-px w-6" : "mx-1 h-6 w-px")} />;
}

/** The floating prompt box: a small caption, the prompt field, then a row of tools and the go button. */
export function PromptDock({
  label = "Prompt",
  tools,
  submit,
  className,
  children,
}: {
  label?: ReactNode;
  tools?: ReactNode;
  submit?: ReactNode;
  className?: string;
  /** The prompt field (a textarea with promptFieldClass). */
  children: ReactNode;
}) {
  return (
    <div className={cn("glass-3 overflow-hidden rounded-panel", className)}>
      <div className="bg-gradient-to-b from-accent/10 to-transparent px-5 pt-3.5 pb-2">
        <p className="text-micro font-medium text-ink-faint">{label}</p>
        <div className="mt-1">{children}</div>
      </div>
      {(tools || submit) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{tools}</div>
          {submit}
        </div>
      )}
    </div>
  );
}

/** The class for a borderless textarea that sits inside a PromptDock. */
export const promptFieldClass = "w-full resize-none bg-transparent text-lead leading-relaxed text-ink placeholder:text-ink-faint outline-none";

/** A floating player bar: cover, title, transport, a scrubber and the time. Controls come in as props. */
export function PlayerBar({
  cover,
  title,
  subtitle,
  transport,
  scrubber,
  time,
  extra,
  className,
}: {
  cover?: string | null;
  title: ReactNode;
  subtitle?: ReactNode;
  transport?: ReactNode;
  scrubber?: ReactNode;
  time?: ReactNode;
  extra?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("glass-3 flex items-center gap-4 rounded-full py-2 pr-5 pl-2", className)}>
      <Thumb src={cover} gradient="linear-gradient(140deg,#a8c5d1,#527daa)" round className="size-11" />
      <div className="w-36 min-w-0">
        <p className="truncate text-body font-medium text-ink">{title}</p>
        {subtitle && <p className="truncate text-caption text-ink-muted">{subtitle}</p>}
      </div>
      {transport && <div className="flex items-center gap-1">{transport}</div>}
      {scrubber && <div className="hidden min-w-24 flex-1 sm:block">{scrubber}</div>}
      {time && <span className="shrink-0 font-mono text-caption tabular-nums text-ink-muted">{time}</span>}
      {extra && <div className="flex items-center gap-1">{extra}</div>}
    </div>
  );
}

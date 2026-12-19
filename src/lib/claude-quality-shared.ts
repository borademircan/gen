// Fast or Best: one setting for everything Claude writes in Gen. Fast keeps each feature's own
// effort; Best has Claude think longer first (high effort), which is slower. Safe to import from pages.

export type ClaudeQuality = "fast" | "best";
export const CLAUDE_QUALITIES: ClaudeQuality[] = ["fast", "best"];

export function isClaudeQuality(v: unknown): v is ClaudeQuality {
  return v === "fast" || v === "best";
}

/** The effort a call runs at: its own for Fast, high for Best. */
export function effortFor<E extends string>(quality: ClaudeQuality, own: E): E | "high" {
  return quality === "best" ? "high" : own;
}

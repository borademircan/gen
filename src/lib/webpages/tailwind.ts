import "server-only";
import { compile } from "tailwindcss";
import { TAILWIND_THEME_CSS } from "./tailwind-theme";

// The CSS for the Tailwind classes the team's agents use (lib/webpages/shorthand): Tailwind's own
// compiler, run in the app on just the classes on the page. The page's design system (the planner's
// custom properties) is in the theme, so `bg-accent`, `text-muted`, `font-head` and `rounded-brand`
// follow the page's look.

const INPUT = `@import "tailwindcss/theme.css" layer(theme);
@theme inline {
  --color-bg: var(--bg); --color-surface: var(--surface); --color-fg: var(--fg); --color-muted: var(--muted);
  --color-accent: var(--accent); --color-accent-fg: var(--accent-fg); --color-line: var(--border);
  --font-head: var(--font-display); --font-body: var(--font-sans);
  --radius-brand: var(--radius); --shadow-brand: var(--shadow);
}
@tailwind utilities;`;

type Compiler = { build(candidates: string[]): string };
const g = globalThis as typeof globalThis & { __genTailwind?: Promise<Compiler> };

const compiler = () =>
  (g.__genTailwind ??= compile(INPUT, {
    base: "/",
    loadStylesheet: async (id: string) => ({ path: id, base: "/", content: id.endsWith("theme.css") ? TAILWIND_THEME_CSS : "" }),
  }).catch((e) => {
    g.__genTailwind = undefined;
    throw e;
  }));

/** Every class in the HTML's class attributes. */
export function classesIn(html: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/\sclass="([^"]*)"/g)) for (const c of m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&").split(/\s+/)) if (c) out.add(c);
  return [...out];
}

const cache = new Map<string, string>();

/** The CSS for these classes (without Tailwind's banner); "" for none, or when Tailwind fails. */
export async function tailwindCss(classes: string[]): Promise<string> {
  if (!classes.length) return "";
  const key = [...classes].sort().join(" ");
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let css = "";
  try {
    css = (await compiler()).build(classes).replace(/^\/\*![^*]*\*\/\s*/, "");
  } catch (e) {
    console.error("[pages] Tailwind couldn't build the page's classes:", e instanceof Error ? e.message : e);
  }
  if (cache.size > 200) cache.clear();
  cache.set(key, css);
  return css;
}

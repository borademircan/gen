// The shorthand the team's agents write their parts in: Pug's indentation syntax (which they know
// well), without any of Pug's code: no expressions, loops, mixins, includes or interpolation of
// values, so nothing an agent writes is ever run on Gen's server. Styling is Tailwind classes
// (compiled to CSS by lib/webpages/tailwind). It's far shorter than HTML and CSS, so parts are written
// faster, and it compiles line by line, so a part shows on the page while it's being written.
//
//   section.grid.gap-6(class="md:grid-cols-2")      a tag, classes, attributes
//     h2.font-head.text-4xl Fresh bread daily        text after the tag
//     p.text-muted
//       | Baked at 5 a.m. #[strong every day].        piped text, inline tags with #[…]
//     a.btn.btn-primary(href="#order") Order          (#id and .class without a tag: a div)
//     ul: li One                                      "tag: tag" nests on one line
//   style.                                            a block of raw text below it
//     [data-agent-part="x"] .glow { … }
//   script.                                           runs on the finished page; `root` is the part
//     root.querySelector("button").onclick = …
//
// Pure; safe to import anywhere.

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW_TEXT = new Set(["style", "script", "pre", "textarea"]);

type Head = { tag: string; attrs: string; rest: string };

const attrEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** `(href="#a" class='x' disabled, data-n=3)` → ` href="#a" class="x" disabled data-n="3"`; also returns the classes. */
function readAttrs(src: string): { out: string; classes: string[] } {
  let out = "";
  const classes: string[] = [];
  const re = /\s*,?\s*([^\s=,()'"]+)(?:\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,()]+))?/gy;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) && m[0]) {
    const name = m[1];
    let v = m[2];
    if (v === undefined) {
      out += ` ${name}`;
      continue;
    }
    if (/^["']/.test(v)) v = v.slice(1, -1).replace(/\\(["'\\])/g, "$1");
    if (name === "class") classes.push(...v.split(/\s+/).filter(Boolean));
    else out += ` ${name}="${attrEsc(v)}"`;
  }
  return { out, classes };
}

/** The end of a `(…)` group starting at `i`, minding quotes. */
function closeParen(s: string, i: number): number {
  let depth = 0;
  let q = "";
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (q) {
      if (c === "\\") j++;
      else if (c === q) q = "";
    } else if (c === '"' || c === "'") q = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return j;
  }
  return -1;
}

/** Splits a tag line into its opening tag (as HTML) and what follows it. */
function readHead(line: string): Head | null {
  const m = line.match(/^([a-zA-Z][\w-]*)?((?:[#.](?:\[[^\]]*\]|[^\s.#(:\[]|:(?![\s]|$))+)*)/);
  if (!m || (!m[1] && !m[2])) return null;
  let tag = m[1] ?? "div";
  let i = m[0].length;
  const classes: string[] = [];
  let id = "";
  for (const t of m[2].match(/[#.](?:\[[^\]]*\]|[^.#\[]|\[)+/g) ?? []) {
    if (t[0] === "#") id = t.slice(1);
    else classes.push(t.slice(1));
  }
  let attrs = "";
  if (line[i] === "(") {
    const end = closeParen(line, i);
    if (end < 0) return null;
    const a = readAttrs(line.slice(i + 1, end));
    attrs = a.out;
    classes.push(...a.classes);
    i = end + 1;
  }
  if (m[1] === undefined && !m[2]) tag = "div";
  const head = `${id ? ` id="${attrEsc(id)}"` : ""}${classes.length ? ` class="${attrEsc(classes.join(" "))}"` : ""}${attrs}`;
  return { tag, attrs: head, rest: line.slice(i) };
}

/** Inline tags in text: `#[strong bold]` and `#[a(href="#x" class="text-[var(--accent)]") link]` (brackets inside are fine). */
function inline(text: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const at = text.indexOf("#[", i);
    if (at < 0) return out + text.slice(i);
    // The matching "]", minding nested brackets and quotes.
    let depth = 0;
    let q = "";
    let end = -1;
    for (let j = at + 1; j < text.length; j++) {
      const c = text[j];
      if (q) {
        if (c === "\\") j++;
        else if (c === q) q = "";
      } else if (c === '"' || c === "'") q = c;
      else if (c === "[") depth++;
      else if (c === "]" && --depth === 0) {
        end = j;
        break;
      }
    }
    if (end < 0) return out + text.slice(i);
    const inner = text.slice(at + 2, end);
    const h = readHead(inner);
    out += text.slice(i, at);
    if (!h) out += text.slice(at, end + 1);
    else {
      const content = inline(h.rest.replace(/^ /, ""));
      out += VOID.has(h.tag) ? `<${h.tag}${h.attrs}>` : `<${h.tag}${h.attrs}>${content}</${h.tag}>`;
    }
    i = end + 1;
  }
}

export type Compiled = { html: string; classes: string[] };

/**
 * Compiles shorthand to HTML. Unfinished input compiles too (every open tag is closed at the end), so
 * the part so far can be shown while it's written; pass `partial` to leave out the line still being
 * written. A part's `script.` blocks are wrapped so `root` is the part's element.
 */
export function compileShorthand(src: string, opts: { partial?: boolean } = {}): Compiled {
  const lines = src.replace(/\r/g, "").replace(/^\s*```[a-z]*\s*\n?/i, "").replace(/\n?```\s*$/, "").split("\n");
  if (opts.partial) lines.pop();
  const out: string[] = [];
  const classes = new Set<string>();
  const stack: { indent: number; close: string }[] = [];
  let block: { indent: number | null; parent: number; tag: string; lines: string[] } | null = null;
  let skipBelow = -1;

  const closeTo = (indent: number) => {
    while (stack.length && stack[stack.length - 1].indent >= indent) out.push(stack.pop()!.close);
  };
  const flushBlock = () => {
    if (!block) return;
    let text = block.lines.join("\n");
    if (block.tag === "script") text = `(() => { const root = document.currentScript && document.currentScript.closest("[data-agent-part]") || document.body;\n${text}\n})();`;
    out.push(text);
    block = null;
  };

  for (const raw of lines) {
    const indent = raw.match(/^[ \t]*/)![0].replace(/\t/g, "  ").length;
    const line = raw.trim();
    if (block) {
      if (!line || indent > block.parent) {
        if (block.indent === null && line) block.indent = indent;
        block.lines.push(line ? raw.replace(/\t/g, "  ").slice(Math.min(indent, block.indent ?? indent)) : "");
        continue;
      }
      flushBlock();
    }
    if (!line) continue;
    if (skipBelow >= 0) {
      if (indent > skipBelow) continue;
      skipBelow = -1;
    }
    closeTo(indent);
    if (line.startsWith("//")) {
      skipBelow = indent;
      continue;
    }
    if (line.startsWith("|")) {
      out.push(inline(line.slice(1).replace(/^ /, "")));
      continue;
    }
    if (line.startsWith("<")) {
      out.push(line);
      continue;
    }
    if (/^(doctype|extends|include|block|mixin|each|for|while|if|else|unless|case|when|default|-|=|!=|\+)(\s|$|\()/.test(line)) {
      // Pug's code (and what's nested under it) isn't supported: skipped, never run.
      skipBelow = indent;
      continue;
    }

    // One line may hold several nested tags: "ul: li: a(href='#') Text".
    let rest = line;
    let depth = 0;
    for (;;) {
      const h = readHead(rest);
      if (!h) {
        out.push(inline(rest));
        break;
      }
      for (const c of (h.attrs.match(/ class="([^"]*)"/)?.[1] ?? "").split(" ")) if (c) classes.add(c.replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
      out.push(`<${h.tag}${h.attrs}>`);
      const close = VOID.has(h.tag) ? "" : `</${h.tag}>`;
      stack.push({ indent: indent + depth * 0.001, close });
      depth++;
      if (h.rest.startsWith(":")) {
        rest = h.rest.slice(1).trim();
        if (rest) continue;
        break;
      }
      if (h.rest === "." || (RAW_TEXT.has(h.tag) && h.rest === "")) {
        block = { indent: null, parent: indent, tag: h.tag, lines: [] };
        break;
      }
      if (h.rest.startsWith("= ") || h.rest.startsWith("!= ")) break;
      const text = h.rest.replace(/^ /, "");
      if (text) {
        if (h.tag === "script") out.push(`(() => { const root = document.currentScript && document.currentScript.closest("[data-agent-part]") || document.body;\n${text}\n})();`);
        else out.push(RAW_TEXT.has(h.tag) ? text : inline(text));
      }
      break;
    }
  }
  flushBlock();
  closeTo(-1);
  return { html: out.join(""), classes: [...classes] };
}

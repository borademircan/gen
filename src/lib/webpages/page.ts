// Pages: webpages Claude writes from a prompt. Like 3D pages (lib/three/page), a page gets no network:
// not in the browser's sandbox and not in the server's headless browser, so everything is inline.
// Pure helpers: safe to import from pages.

/**
 * The Content-Security-Policy a page is served with: its own sandbox (no cookies, no Gen API, no
 * navigating the window that shows it) and no network at all.
 */
export function webPageCsp(opts: { sandbox?: boolean } = { sandbox: true }): string {
  return [
    ...(opts.sandbox ? ["sandbox allow-scripts"] : []),
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "media-src data: blob:",
    "font-src data:",
    "connect-src data: blob:",
    "form-action 'none'",
  ].join("; ");
}

/**
 * The page for an <iframe srcdoc> on Gen (nginx forbids framing any URL of the site), with the same
 * policy as a <meta> tag. A <meta> policy can't hold `sandbox`: the iframe's sandbox attribute does that.
 */
export function framedWebPage(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${webPageCsp({ sandbox: false })}">`;
  return inHead(html, `${meta}<script>${FRAME_LINKS}</script>`);
}

/**
 * Puts Gen's own tags first in the page's <head>. Not before </body>: a page whose markup is broken
 * further down (a tag left open by its author) could swallow them there, and show a script as text.
 */
export function inHead(html: string, tags: string): string {
  const head = html.match(/<head[^>]*>/i);
  if (head && head.index !== undefined) return html.slice(0, head.index + head[0].length) + tags + html.slice(head.index + head[0].length);
  const doctype = html.match(/^\s*<!doctype[^>]*>/i);
  return doctype ? doctype[0] + tags + html.slice(doctype[0].length) : tags + html;
}

/**
 * Links inside a page shown in Gen's frame. In an <iframe srcdoc>, the browser reads "#pricing" against
 * Gen's own address, so following it would load Gen inside the frame (which Gen refuses). Same-page
 * links scroll to their section instead; links that would leave the page do nothing (the page has no
 * network, and the frame can't open other sites).
 */
export const FRAME_LINKS = String.raw`(() => {
  addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const a = e.target && e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    const href = a.getAttribute("href") || "";
    if (href.startsWith("javascript:")) return;
    e.preventDefault();
    if (href === "#" || href === "#top") return void scrollTo({ top: 0, behavior: "smooth" });
    if (href.startsWith("#")) {
      let id = href.slice(1);
      try { id = decodeURIComponent(id); } catch {}
      const el = document.getElementById(id) || document.getElementsByName(id)[0];
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
})();`;

/** The page's <title>, cleaned up, for its name in Gen. */
export function webPageTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  // The title is HTML text: "Spoke &amp; Wrench" is called "Spoke & Wrench".
  const text = (m?.[1] ?? "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&(lt|gt|quot|apos|nbsp);/g, (_, e: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " })[e] ?? "")
    .replace(/&amp;/g, "&");
  return text.replace(/\s+/g, " ").trim().slice(0, 80);
}

const RULES = [
  "The page has no network: nothing may load from a URL (no CDNs, frameworks, web fonts, images, icons or fetch). Write plain HTML, CSS and JavaScript inline in the one file. Draw pictures and icons as inline SVG or CSS (gradients, shapes); use system font stacks.",
  "Links only go to sections of the same page (#id); a form handles submit in JavaScript (preventDefault) and shows its result on the page.",
  "It must work from 360 px phones to wide desktop screens: responsive layout, no horizontal scrolling.",
  "Make it look professionally designed: a clear visual hierarchy, a considered palette and type scale, generous spacing, accessible contrast, subtle motion where it helps (respect prefers-reduced-motion).",
  "Write real, specific content for what the page is for, never lorem ipsum.",
].join("\n");

/** For a new page. */
export function webPageSystem(): string {
  return [
    "You write a single self-contained HTML file: a complete webpage for what the request describes (a landing page, a portfolio, a menu, an event page, a small tool…).",
    'Give it a short, descriptive <title> and a <meta name="viewport" content="width=device-width, initial-scale=1">.',
    RULES,
    "Reply with the HTML only, starting with <!doctype html>. No explanation and no code fence.",
  ].join("\n");
}

/** For revising an existing page. */
export function webPageEditRules(): string {
  return [
    "You change an existing webpage (a single self-contained HTML file).",
    "Make only the change asked for. Keep everything else exactly as it is.",
    "The same rules still hold:",
    RULES,
  ].join("\n");
}

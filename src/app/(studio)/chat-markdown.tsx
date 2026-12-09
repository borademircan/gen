"use client";

import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

// Markdown for assistant replies. react-markdown never renders raw HTML from the text, so a
// reply can't inject markup; links to this app stay in the tab, others open a new one.
const link = "text-accent-strong underline decoration-accent/40 underline-offset-2 hover:text-ink hover:decoration-ink/60";

const components: Components = {
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-ink-faint">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-ink-faint">{children}</ol>,
  h1: ({ children }) => <h3 className="mt-3 mb-1 text-lead font-semibold text-ink">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-3 mb-1 text-lead font-semibold text-ink">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-3 mb-1 font-medium text-ink">{children}</h4>,
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  a: ({ href = "", children }) =>
    href.startsWith("/") ? (
      <Link href={href} className={link}>
        {children}
      </Link>
    ) : (
      <a href={href} target="_blank" rel="noreferrer" className={link}>
        {children}
      </a>
    ),
  code: ({ children, className }) =>
    className ? (
      <code className={`${className} block`}>{children}</code>
    ) : (
      <code className="rounded-chip bg-surface-3 px-1.5 py-0.5 font-mono text-[0.85em] text-ink">{children}</code>
    ),
  pre: ({ children }) => <pre className="my-2 overflow-x-auto rounded-control border border-line bg-surface-1 p-3 font-mono text-caption text-ink-soft">{children}</pre>,
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-accent/40 pl-3 text-ink-muted">{children}</blockquote>,
  hr: () => <hr className="my-3 border-line" />,
  // Pictures only from this app and Pexels' image server (stock choices); anything else shows as a link.
  img: ({ src, alt }) => {
    const url = typeof src === "string" ? src : "";
    if (!url.startsWith("/") && !url.startsWith("https://images.pexels.com/")) {
      return url ? (
        <a href={url} target="_blank" rel="noreferrer" className={link}>
          {alt || "image"}
        </a>
      ) : null;
    }
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={alt ?? ""} loading="lazy" className="my-1 inline-block max-h-32 max-w-full rounded-control border border-line align-top shadow-card" />;
  },
  table: ({ children }) => (
    <div className="my-2 max-w-full overflow-x-auto rounded-control border border-line [scrollbar-width:thin]">
      <table className="w-full border-collapse text-left text-caption">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b border-line-strong bg-surface-2 px-2.5 py-1.5 font-medium text-ink-muted">{children}</th>,
  td: ({ children }) => <td className="border-b border-line px-2.5 py-1.5 align-top">{children}</td>,
};

export function ChatMarkdown({ text }: { text: string }) {
  return (
    <div className="min-w-0 max-w-full text-body break-words text-ink-soft">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

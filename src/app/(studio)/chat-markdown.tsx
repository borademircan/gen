"use client";

import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

// Markdown for assistant replies. react-markdown never renders raw HTML from the text, so a
// reply can't inject markup; links to this app stay in the tab, others open a new one.
const components: Components = {
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  h1: ({ children }) => <h3 className="mt-3 mb-1 font-semibold">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-3 mb-1 font-semibold">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-3 mb-1 font-medium">{children}</h4>,
  strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
  a: ({ href = "", children }) =>
    href.startsWith("/") ? (
      <Link href={href} className="underline hover:text-white">
        {children}
      </Link>
    ) : (
      <a href={href} target="_blank" rel="noreferrer" className="underline hover:text-white">
        {children}
      </a>
    ),
  code: ({ children, className }) =>
    className ? (
      <code className={`${className} block`}>{children}</code>
    ) : (
      <code className="rounded bg-white/10 px-1 py-0.5 font-mono text-[0.85em]">{children}</code>
    ),
  pre: ({ children }) => <pre className="my-2 overflow-x-auto rounded-md bg-black/60 p-2 font-mono text-xs">{children}</pre>,
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-white/20 pl-3 text-white/70">{children}</blockquote>,
  hr: () => <hr className="my-3 border-white/10" />,
  // Pictures only from this app and Pexels' image server (stock choices); anything else shows as a link.
  img: ({ src, alt }) => {
    const url = typeof src === "string" ? src : "";
    if (!url.startsWith("/") && !url.startsWith("https://images.pexels.com/")) {
      return url ? (
        <a href={url} target="_blank" rel="noreferrer" className="underline hover:text-white">
          {alt || "image"}
        </a>
      ) : null;
    }
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={alt ?? ""} loading="lazy" className="my-1 inline-block max-h-32 max-w-full rounded-md border border-white/10 align-top" />;
  },
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b border-white/20 px-2 py-1 font-medium text-white/70">{children}</th>,
  td: ({ children }) => <td className="border-b border-white/5 px-2 py-1 align-top">{children}</td>,
};

export function ChatMarkdown({ text }: { text: string }) {
  return (
    <div className="text-sm break-words text-white/90">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

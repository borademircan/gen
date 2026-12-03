import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-hosted on a VPS in Docker: standalone output gives a minimal server bundle.
  output: "standalone",
  // The Agent SDK starts Claude Code from a platform-specific binary package it finds at runtime,
  // which build tracing can't see, so the SDK and its binaries are copied into the bundle as-is.
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk"],
  outputFileTracingIncludes: {
    "/**": ["./node_modules/.pnpm/@anthropic-ai+claude-agent-sdk*/**/*"],
  },
  // cacheComponents is off on purpose: every page here is per-user and session-gated,
  // so there's nothing to prerender and the Suspense-everywhere rules add no value.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

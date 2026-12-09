# Contributing to Gen

Thanks for helping. Bug fixes, new models, docs and price corrections are all welcome.

## Before you start

- **Small fix?** Open a pull request directly.
- **New feature or a bigger change?** Open an issue first so we can agree on the approach.
- **Security problem?** Don't open an issue; see [SECURITY.md](SECURITY.md).

## Run it locally

Follow the [Quick start](README.md#quick-start). To work without spending anything, set
`ENABLE_MOCK_PROVIDER=1` in `.env` and restart both `pnpm dev` and `pnpm worker`: free mock models then
appear for images, video, voice and talking clips. A prompt containing the word "fail" makes a mock
job fail, so you can test error paths.

## Checks

Run these before you open a pull request. The route types are generated, so `next typegen` comes
first on a fresh clone:

```bash
pnpm exec next typegen
pnpm typecheck
pnpm lint
pnpm test
```

Changes to boards, apps, the job queue or the assistant should also pass the end-to-end check, which
uses only mock models (start a worker first):

```bash
ENABLE_MOCK_PROVIDER=1 pnpm worker          # in one terminal
ENABLE_MOCK_PROVIDER=1 pnpm check:graph     # in another
```

## Good first contributions

- **Prices and models.** Model prices live in `src/db/seed.ts`, each with the page and date it was
  checked. Providers change prices often; a pull request with the new price and source is very useful.
- **Tests.** Pure logic such as pricing (`src/lib/pricing.ts`) and the graph engine (`src/lib/graph.ts`)
  needs more unit tests (`*.test.ts`, run by Vitest).
- **Docs.** Anything that confused you while setting Gen up.

## Code notes

- Next.js 16 changed a lot. Read the guide in `node_modules/next/dist/docs/` before writing Next code;
  middleware lives in `src/proxy.ts`.
- Pages and API routes call functions in `src/lib/`. The assistant's tools (`src/lib/agent.ts`) call
  the same functions, so a feature added there is usually one tool away from the assistant.
- Anything that costs money is quoted first (`quoteDryRun`), and the spend ledger records every
  finished job.
- Money is stored as integer micro-dollars.

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).

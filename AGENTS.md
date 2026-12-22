# Repository Instructions

- Use Bun for package management and scripts in this repository.
- Prefer `bun install` for dependencies and `bun run <script>` for package scripts.
- Do not use `npm`, `pnpm`, or `yarn` unless explicitly requested.

## TypeScript

- TypeScript strict mode is enabled; use proper types for everything.
- Never use type casting like `as SomeType`; fix types properly instead.
- Never use `any`.
- Never use `// @ts-nocheck` or `// @ts-ignore`; fix types properly instead.
- Use type imports for types, for example `import type { QueryClient } from "@tanstack/react-query"`.
- One React component per `.tsx` file, small helper components included; give each its own file named after it. Enforced by `react/no-multi-comp`.
- Use the `@/*` path alias for source imports.
- Run TypeScript (`bun run typecheck`) and lint (`bun run lint`) every time code edits are made.
- Generated files are exempt from these rules and must not be hand-edited: `src/routeTree.gen.ts` (TanStack Router). Fix the generator's input instead.

## UI components

- Before building a control or UI element that `src/components/ui/` does not have yet, check whether shadcn/ui has it (`bunx shadcn add <name> --view` shows the source without writing it). If it does, add it with the CLI instead of hand-rolling markup.
- Adapt what the CLI adds: split it one component per file, trim it to the parts used, and revert any existing file the CLI rewrote.
- Import `cn` from `@/lib/utils`, never from the `cn` package. Enforced by `no-restricted-imports`.
- Build only what shadcn/ui does not offer, and say why in a comment.

## Documentation

- `README.md` is a short landing page and an index; the substance lives in `docs/`.
- Keep `docs/` in step with the code in the same change. A change to behaviour, a route, an environment variable, a script or a workflow is not done until the matching doc says the new truth.
- Which doc owns what:
  - `docs/getting-started.md`: prerequisites, scripts, linting and formatting, unit tests, the verify loop, generated code, the stack.
  - `docs/data-loading.md`: server functions and TanStack Query, the query client in `src/router.tsx`, the `*.queries.ts` factories, how a route loads and reads them.
  - `docs/data.md`: the game data's files and zod schemas, the network registry, the server-only loader and its cache, the fixture, `data:check`.
  - `docs/api.md`: the services in `src/lib/game/`, their server functions and REST routes under `/api/v1`, the shared schemas, the error format, versioning, the table of operations.
  - `docs/push.md`: push notifications: registering an iOS device, the Redis keys of the device store, dropping stale tokens, the APNs client in `src/lib/push/apns.ts`, campaigns (slots, QStash, the daily cron, the payload the app gets, never sending twice), their variables.
  - `docs/design-system.md`: the design's colour tokens in light and dark, the Barlow fonts, shape, the contrast test, defaults for what the design does not draw.
  - `docs/i18n.md`: Paraglide, locale routing (`/` Dutch, `/en` English, `/de` German, `/fr` French), the language switch, messages and their compile step.
  - `docs/site-shell.md`: the skip link, focus ring, header, the hero of every page, footer and its legend slot, the shell's page paths, the not-found and error pages.
  - `docs/station-search.md`: the station search combobox, its matching, keyboard and screen reader behaviour, the combobox parts in `src/components/ui/`.
  - `docs/guess-list.md`: the guess list, its rows and summaries, the trip line's width, segments, change rings and labels, the time grid, the game legend, the screen reader text.
  - `docs/game.md`: the game page at `/`, its route and loader, the progress dots, the game state and the guess mutation, how a game is kept in `localStorage`.
  - `docs/railway.md`: the 3D model railway in the hero: what it may show, how trips lie on the tracks, its movement, the three.js worker, its colours by day and night, the still picture for browsers that cannot draw it.
  - `docs/statistics.md`: the player's record (played, won, streaks, guesses needed), how it is worked out from kept games, the streak rules, the record on the solved screen, the statistics dialog and its dialog parts in `src/components/ui/`.
  - `docs/share.md`: the share text and its grid, the Share result button and its clipboard copy, the "What you'll share" preview.
  - `docs/how-to-play.md`: the How to play page at `/hoe-te-spelen`, its rules, example trip and legend.
  - `docs/about-privacy-terms.md`: the About page at `/over` and its data attribution, the privacy policy at `/privacy`, the terms of use at `/voorwaarden`, and what must change in the policy when the site's data handling does.
  - `docs/archive.md`: the archive at `/archief` and its list, playing an earlier puzzle at `/archief/{number}`, the 404 for a future puzzle, the archive mark that keeps a game out of the streak.
  - `docs/network-picker.md`: the network routes under `/{network}`, the `/` redirect, the `trackdown-network` cookie that keeps the choice, the header's network pill and picker, adding a network.
  - `docs/seo.md`: the `seo()` helper and each page's title, description, canonical URL and hreflang links, the share image, the favicon and icons, the sitemap, `robots.txt` and the API's `noindex`.
  - `docs/deploy.md`: Nitro's preset detection, the `.vercel/output` layout, the function region, the game data's build-time variables, the deploy workflow and its secrets, the Vercel project and its environments, a manual deploy.
  - `docs/logging.md`: server logs and traces, PostHog EU, startup validation, Vercel flushing, privacy filtering, and the telemetry tests.
  - `docs/analytics.md`: the consent banner and status, native consent forms and cookie settings, the versioned consent cookie, the browser analytics integration contract, and the typed game events.
  - `docs/errors-and-headers.md`: the security headers, the Content-Security-Policy and its nonce, the static files' headers on Vercel, the Preview toolbar hosts, and the jitless `@/lib/zod`.
  - `docs/accessibility.md`: the axe and Lighthouse budgets, the checked pages, keyboard play, names that match what is shown, font preloads and fallbacks, compression, the browser checks (`e2e/`, `playwright.config.ts`, `lighthouserc.yml`), the shifted clock and the CI job.
  - `docs/admin.md`: the admin area at `/admin`, GitHub sign-in (Arctic, state, PKCE) and the allowlist, sessions in Redis and their cookie, sign-out, the admin API under `/api/admin/*` and its bearer token, the notifications page at `/admin/notifications` (composing, the test send, the list) and its server functions, the local development sign-in.
- A new feature area gets its own `docs/<feature>.md`, an entry in the README's documentation list and a line in the list above.

## Strict Boolean Expressions

- Explicitly check nullable values with `value != null`.
- Explicitly check arrays with `array.length > 0`.
- Do not use truthy checks for nullable values, such as `if (value)` or `if (array)`.
- Boolean checks are fine for actual booleans, such as `if (isLoading)` or `if (!isError)`.

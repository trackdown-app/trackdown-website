# Trackdown website

The Trackdown website. TanStack Start with shadcn/ui, rendered on the server by a Nitro server.

## Quick start

```bash
bun install
bun run dev
```

The site runs on http://localhost:3000.

## Scripts

| Script | What it does |
| --- | --- |
| `bun run dev` | Development server on port 3000 |
| `bun run build` | Production build into `.output/` |
| `bun run start` | Runs the production build with Node, with the settings from `.env` and `.env.local` when present |
| `bun run preview` | Serves the production build through Vite |
| `bun run typecheck` | Compiles messages, then type-checks with `bun check` (TypeScript 7) |
| `bun run lint` | Compiles messages, then runs `bun lint` and checks formatting |
| `bun run test` | Compiles messages, then runs the unit tests with `bun test` |
| `bun run test:browser` | Playwright: axe and keyboard checks against the production build |
| `bun run lighthouse` | Lighthouse CI: the game page's performance budgets against the production build |
| `bun run paraglide:compile` | Compiles `messages/` into `src/paraglide/` (also on `postinstall`) |
| `bun run data:check [dir]` | Checks a trackdown-data `data/` folder (default `TRACKDOWN_DATA_DIR`) against the loader's schemas |
| `bun run build:guard [dir]` | After a build, fails when anything from a trackdown-data `data/` folder (default `TRACKDOWN_DATA_DIR`) is in the static output |
| `bun run openapi` / `openapi:check` | Writes / checks `openapi/v1.json`, the OpenAPI spec of `/api/v1` |
| `bun run format` / `format:check` | Formats / checks formatting with `bun fmt` |

## Documentation

- [Getting started](docs/getting-started.md)
- [Data loading](docs/data-loading.md)
- [Game data](docs/data.md)
- [API](docs/api.md)
- [Push notifications](docs/push.md)
- [Internationalisation](docs/i18n.md)
- [Design system](docs/design-system.md)
- [Site shell](docs/site-shell.md)
- [Station search](docs/station-search.md)
- [Guess list](docs/guess-list.md)
- [Game page](docs/game.md)
- [Model railway](docs/railway.md)
- [Sharing a result](docs/share.md)
- [Statistics](docs/statistics.md)
- [How to play](docs/how-to-play.md)
- [About, privacy and terms](docs/about-privacy-terms.md)
- [Archive](docs/archive.md)
- [Network picker](docs/network-picker.md)
- [SEO and link previews](docs/seo.md)
- [Deploy](docs/deploy.md)
- [Server logs and traces](docs/logging.md)
- [Analytics and cookie consent](docs/analytics.md)
- [Security headers](docs/errors-and-headers.md)
- [Accessibility and performance](docs/accessibility.md)
- [Admin area](docs/admin.md)

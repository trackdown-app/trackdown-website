# Deploy

Vercel hosts the site and its API. TanStack Start reaches Vercel through Nitro, which writes Vercel's [Build Output API](https://vercel.com/docs/build-output-api) layout into `.vercel/output/` when it builds under `vercel build`.

## The build

`nitro()` in `vite.config.ts` sets no `preset`. Nitro picks one from the environment:

- Under `vercel build` on a laptop (or on Vercel's builders) the `VERCEL` variable is set, so Nitro uses the `vercel` preset and writes `.vercel/output/`.
- Anywhere else, such as a local `bun run build` or CI's Build check, it uses the Node server preset and writes `.output/`, which `bun run start` runs ([getting-started.md](getting-started.md#scripts)). That build also gets `compressPublicAssets`: a gzip and a brotli copy of every script, stylesheet and SVG, which the Node server sends to a browser that accepts them. A Vercel build (`VERCEL` or `NITRO_PRESET=vercel` set) leaves them out, since Vercel's CDN compresses on its own ([accessibility.md](accessibility.md#compression)).
- On GitHub Actions Nitro detects GitHub before it looks at `VERCEL`, so even `vercel build` would get the Node server preset, and Vercel then fails looking for a static `dist/`. The deploy workflow sets `NITRO_PRESET=vercel` on its build step for that reason.

`NITRO_PRESET=vercel bun run build` forces the `vercel` preset without the Vercel CLI, to look at the output.

`.vercel/output/` holds:

- `static/`: the client build (scripts, the stylesheet, the Barlow fonts) under `/assets/`, served by Vercel's CDN with `Cache-Control: public, max-age=31536000, immutable`, since every file name carries a content hash.
- `functions/__server.func/`: the Start server as one Node function. Every request that matches no static file goes to it, so every page renders on the server.
- `config.json`: the routes that send `/assets/*` to the CDN and the rest to the function.

The function runs in `fra1` (Frankfurt), the Vercel region closest to the Netherlands: `vercel.functions.regions` in the `nitro()` options, which only the `vercel` preset reads. Nitro writes it into the function's `.vc-config.json`.

`vercel.config.routes` in the same options puts one route first in `.vercel/output/config.json`: the security headers on every answer, static files included, with `continue: true` so routing goes on to the files and the server ([errors-and-headers.md](errors-and-headers.md#static-files)). On a preview deployment (`VERCEL_ENV=preview`, set by Vercel) the Content-Security-Policy also allows the Vercel Toolbar.

`vercel.config.crons` puts the site's one cron job in the same file: `GET /api/internal/notifications/arm`, daily at 03:00 UTC ([push.md](push.md#scheduling)). Vercel runs crons on Production only; the Hobby plan allows one run a day, some time within that hour.

`.vercel/` is ignored by Git: it holds the build output and the local project link from `vercel link`.

## The game data

The game data lives in the private `trackdown-app/trackdown-data` repository; this repository is public. The data goes into the build, never into Git here, `public/` or the static output, and the token that reads it goes nowhere but the deploy workflow's checkout step.

Two build-time variables, read by `vite.config.ts` (from the environment, or `.env` / `.env.local` through Vite's `loadEnv`):

| Variable             | What it is                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| `TRACKDOWN_DATA_DIR` | The `data/` folder of a trackdown-data checkout, relative or absolute. Unset, the build carries no data. |
| `TRACKDOWN_DATA_REF` | The trackdown-data commit the build is made from. Unset, it is `local`.                                  |

- **The data.** `TRACKDOWN_DATA_DIR` becomes Nitro's `assets:trackdown-data` storage mount (`serverAssets` in the `nitro()` options), read on the server with `useStorage("assets:trackdown-data")`. In development Nitro reads the files from disk. In a build every file becomes a lazy import inside the server function, so it is loaded only when asked for and is never a static file. Nitro bundles them only once server code calls `useStorage()`, which the loader in `src/lib/data/trackdown-data.ts` does ([data.md](data.md)); while no server function reads it, the build holds no data. `useStorage()` runs on `unstorage`, which Nitro treats as an optional runtime dependency: it is listed in `package.json` so a clean install (CI, Vercel) has it, rather than Nitro adding it during a build.
- **The data ref.** `define` writes `TRACKDOWN_DATA_REF` into the build as `import.meta.env.TRACKDOWN_DATA_REF`, for `/api/v1/meta`. It only lands in a bundle whose code reads it. Unit tests run without `vite.config.ts`, so a test that reads it stubs it with `vi.stubEnv`.
- **Locally.** Copy `.env.example` to `.env.local`. It points `TRACKDOWN_DATA_DIR` at `../TrackdownData/data`, a trackdown-data clone next to this repository.

## The deploy workflow

`.github/workflows/deploy.yml` deploys every pull request to Preview, and every push to `main` and every dispatch from `main` to Production. A newer push to a pull request cancels its running preview deploy; production deploys queue, and GitHub keeps one waiting run, so a newer one replaces it.

1. Checks out this repository, then trackdown-data into `.trackdown-data/` (Git-ignored, outside `public/`), only its `data/` folder: the dispatched `data_ref`, or else the tip of its `main`. Both checkouts use `persist-credentials: false`, so no token is left in a `.git/config`.
2. Pins the deploy to that commit: its SHA becomes `TRACKDOWN_DATA_REF`. The step summary names it next to the deployment URL.
3. `bun install`, then `bun run data:check` on the checkout, which fails the deploy when a data file does not match the loader's schemas ([data.md](data.md#checking-the-data)), then `vercel pull`, `vercel build` (with `TRACKDOWN_DATA_DIR` and `TRACKDOWN_DATA_REF`), `bun run build:guard` on the checkout, which fails the deploy before anything is uploaded when any of the data is in `.vercel/output/static` ([data.md](data.md#the-build-guard)), and `vercel deploy --prebuilt`, with `--prod` for production. The Vercel CLI is the `vercel` dev dependency. Only `.vercel/output/` is uploaded.
4. The job runs in the GitHub environment `Preview` or `Production`, whose URL is the deployment, so a pull request links its preview.

It uses `pull_request`, never `pull_request_target`: a pull request from a fork gets no secrets, and neither does one from Dependabot. The job skips those instead of failing, so code from outside the repository never runs next to a secret. They still get the CI checks (`pr.yml`), which need no data.

What the repository needs, in its settings (Secrets and variables → Actions):

| Name                   | Kind     | What it is                                                                                                                                |
| ---------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `TRACKDOWN_DATA_TOKEN` | Secret   | Fine-grained personal access token: resource owner `trackdown-app`, only the `trackdown-data` repository, permission Contents: read-only. |
| `VERCEL_TOKEN`         | Secret   | A Vercel access token scoped to `bram-gussekloos-projects`.                                                                               |
| `VERCEL_ORG_ID`        | Variable | The scope's ID (`orgId` in `.vercel/project.json` after `vercel link`).                                                                   |
| `VERCEL_PROJECT_ID`    | Variable | The project ID (`projectId` in the same file).                                                                                            |

Neither token is a Vercel environment variable: the data token stays in GitHub, and the build reads the data from the runner's disk.

## When the data changes

A push to trackdown-data's `main` that touches `data/` (the December timetable rebuild, say) deploys production here without anyone running a deploy:

1. trackdown-data's `.github/workflows/redeploy-website.yml` runs `gh workflow run deploy.yml --repo trackdown-app/trackdown-website --ref main -f data_ref=<the pushed SHA>`. It checks out nothing and its `GITHUB_TOKEN` gets no permissions.
2. This repository's deploy workflow takes that `workflow_dispatch` like a push to `main`: it checks the `data_ref` is a full 40-character SHA, checks out trackdown-data at that commit, and deploys production. `TRACKDOWN_DATA_REF`, and so `/api/v1/meta`, is that SHA.

The dispatch is `workflow_dispatch`, not `repository_dispatch`, for the token's scope. `repository_dispatch` takes Contents: write on this repository, enough to push to `main`. `workflow_dispatch` takes Actions: write, which can start, rerun and cancel this repository's workflows but cannot read or change its code or secrets. A dispatch from another branch skips the job, so the token cannot deploy production from anything but `main`.

What trackdown-data needs, in its settings (Secrets and variables → Actions):

| Name                   | Kind   | What it is                                                                                                                                       |
| ---------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WEBSITE_DEPLOY_TOKEN` | Secret | Fine-grained personal access token: resource owner `trackdown-app`, only the `trackdown-website` repository, permission Actions: read and write. |

To redeploy by hand, for example after rotating a token: Actions → Deploy → Run workflow on `main`, with `data_ref` empty for the tip of trackdown-data's `main`, or a commit SHA to deploy (or roll back to) that commit.

## The Vercel project

The project is `trackdown-website` in Bram's personal Vercel scope, `bram-gussekloos-projects` (a Hobby account). Its URL is `trackdown-website.vercel.app`.

- **Git builds are off.** `vercel.json` sets `git.deploymentEnabled` to `false`, so a push does not make Vercel build. The repository stays connected to the project, which only labels deploys with their commit. Deploys come from the deploy workflow (above), which builds with `vercel build` and uploads the result with `vercel deploy --prebuilt`.
- **Deployment protection.** Vercel Authentication guards every deploy except those on a custom domain, so `trackdown-website.vercel.app` asks for a Vercel login until the site gets its own domain.
- **Environments.** Preview (every deploy without `--prod`) and Production (`--prod`). The data and its ref are built in (above). A variable the server needs at runtime is added to both in the project's settings (or with `vercel env add <name> <environment>`) and listed here; a changed value reaches only the deploys made after it:

    | Variable                | Value                                                                                                                                                                                                                                                                             |
    | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | `TRACKDOWN_CLIENT_KEYS` | The client keys the REST API accepts, comma-separated, read at runtime ([api.md](api.md#client-identification), where [Rotating a key](api.md#rotating-a-key) says how to change it). Sensitive. Unset, every REST call but `openapi.json` is refused.                            |
    | `POSTHOG_PROJECT_TOKEN` | The PostHog project token (`phc_...`) for server logs and traces to the EU cloud. Sensitive, server-only, required at startup on Vercel. Add to both Preview and Production before deploying this telemetry integration; never prefix with `VITE_`. See [logging.md](logging.md). |

- **Region.** The function region comes from the build (see above), because a prebuilt deploy carries its own function config. `regions` in `vercel.json` sets the project's default to `fra1` as well, so the deploy's own region matches.

Browser analytics uses the public ingestion token in `src/lib/analytics/posthog-client.ts` and the managed EU proxy at `https://t.trackdown.nl`; it needs no Vercel environment variable. Before deploying, enable cookieless tracking and confirm IP discard in the PostHog project. DNS must keep `t.trackdown.nl` pointing to its provisioned EU proxy CNAME. See [analytics.md](analytics.md#posthog-project-and-proxy) for setup and manual verification. The runtime server telemetry variable above remains separate.

### Production-only App Attest

App Attest and Redis configuration is optional and can be scoped to **Production
only**. Leave all `TRACKDOWN_ATTEST_*` and `UPSTASH_REDIS_REST_*` variables absent
in Preview. An unset `TRACKDOWN_ATTEST_MODE` disables verification and enrollment
without creating a Redis client or reading Apple app identity. Existing game API
calls and caching continue normally; enrollment endpoints answer `404 not_found`.
Preview still needs the existing client-key and telemetry configuration above.

In Production, set `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`,
`TRACKDOWN_ATTEST_TEAM_ID`, `TRACKDOWN_ATTEST_BUNDLE_ID` and
`TRACKDOWN_ATTEST_MODE=observe` to begin rollout. See [api.md](api.md#app-attest)
for enforcement. Explicitly enabled enforcement never silently turns off when
credentials are missing: required clients continue to fail closed.

### Push notifications

The push device store, the APNs client and the campaigns ([push.md](push.md)) are Production only too, like App Attest. Every variable is Sensitive and set in Production alone (`vercel env add <name> production`):

| Variable                                             | Value                                                                   |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | The Redis database App Attest uses; the devices live in it too.         |
| `APNS_KEY_ID`                                        | The APNs auth key's ID, from the Apple Developer account.               |
| `APNS_TEAM_ID`                                       | The Apple Developer team ID.                                            |
| `APNS_BUNDLE_ID`                                     | `nl.trackdown.Trackdown`, the `apns-topic`.                             |
| `APNS_PRIVATE_KEY`                                   | The `.p8` file's contents, PEM; its line breaks may be written as `\n`. |
| `QSTASH_TOKEN`                                       | QStash's token, from the Upstash console.                               |
| `QSTASH_URL`                                         | QStash's API URL, only when the console lists one.                      |
| `QSTASH_CURRENT_SIGNING_KEY`                         | Checks that a call to the send route comes from QStash.                 |
| `QSTASH_NEXT_SIGNING_KEY`                            | The key QStash moves to when the current one is rotated.                |
| `CRON_SECRET`                                        | A random string, which Vercel sends with every cron call.               |

In Preview, leave them unset: without Redis, `PUT` and `DELETE /api/v1/devices/{deviceToken}` answer `503 service_unavailable`, which the app treats as "try again later", and `apnsClientFromEnv()` is `null`. No campaign can be made there, and the two internal routes answer 401.

### Production-only admin sign-in

The admin area ([admin.md](admin.md)) reads these at runtime. Like the App
Attest ones, they are Sensitive and set in **Production only**; without Redis
(Preview) the admin area is off whatever else is set.

| Variable                               | What it is                                                                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TRACKDOWN_ADMIN_GITHUB_CLIENT_ID`     | The client ID of the `Trackdown admin` GitHub OAuth app, owned by `trackdown-app`, whose callback is `https://www.trackdown.nl/admin/auth/callback`. |
| `TRACKDOWN_ADMIN_GITHUB_CLIENT_SECRET` | That OAuth app's client secret.                                                                                                                      |
| `TRACKDOWN_ADMIN_GITHUB_IDS`           | The numeric GitHub user IDs that may sign in, comma-separated. Taking one out (and redeploying) revokes that account's sessions at once.             |
| `TRACKDOWN_ADMIN_TOKEN`                | The bearer token scripts send to `/api/admin/*`, such as the trackdown-data deploy. Unset, no token is accepted.                                     |

Sessions use the same `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`
as App Attest. `TRACKDOWN_ADMIN_DEV_LOGIN` is for local development only and
never belongs in a Vercel environment; a build ignores it, and so does
`VERCEL_ENV=production` ([admin.md](admin.md#local-development)).

## A manual deploy

With the Vercel CLI (`bunx vercel`), logged in as the owner of the scope (`bunx vercel login`):

```bash
bunx vercel link --scope bram-gussekloos-projects --project trackdown-website
bunx vercel pull --environment=preview
TRACKDOWN_DATA_DIR=../TrackdownData/data TRACKDOWN_DATA_REF=$(git -C ../TrackdownData rev-parse HEAD) bunx vercel build
bunx vercel deploy --prebuilt
```

`vercel link` writes `.vercel/project.json`, which ties this checkout to the project. `vercel pull` fetches the environment's variables and project settings into `.vercel/`, which `vercel build` reads. For production: `vercel pull --environment=production`, `vercel build --prod`, `vercel deploy --prebuilt --prod`.

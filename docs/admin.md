# Admin area

The admin area is for the site's maintainers: today a page that says who is signed in, and an admin API under `/api/admin/*` that later work (push notification campaigns) builds on. Maintainers sign in with GitHub and are let in by their GitHub user ID. The code is in `src/lib/admin/`.

## When it is on

The admin area keeps its sessions in Upstash Redis, so it is on only where `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set: Production. On Preview, which has no Redis, `/admin` says the admin area is off, `/admin/login` goes back to it, and every `/api/admin/*` call answers `404 not_found`.

The local development sign-in ([below](#local-development)) is the one exception: it keeps its sessions in the development server's memory.

## Signing in

1. `/admin` without a session shows **Sign in with GitHub**, a plain link to `/admin/login`.
2. `GET /admin/login` makes a random state and a PKCE code verifier (32 random bytes each, base64url), keeps both for ten minutes in the `__Host-trackdown-admin-oauth` cookie, and sends the browser to GitHub's authorize page with the state, the S256 code challenge and no scopes: the public profile is all it reads. Arctic's `GitHub` provider sends no PKCE challenge, so `src/lib/admin/github-oauth.ts` uses Arctic's generic `OAuth2Client` with GitHub's endpoints.
3. GitHub sends the browser back to `GET /admin/auth/callback?code=…&state=…`. The callback clears the sign-in cookie whatever happens, so a state works once, and then:
    - refuses a missing code, a missing cookie or a state that does not match the cookie's, without calling GitHub (`/admin?error=failed`);
    - trades the code and the verifier for an access token, reads `GET https://api.github.com/user` with it and forgets the token;
    - refuses an account whose numeric ID is not in `TRACKDOWN_ADMIN_GITHUB_IDS` (`/admin?error=denied`). IDs, not logins, because a login can be renamed and then claimed by someone else. An entry that is not a positive whole number, or is past `Number.MAX_SAFE_INTEGER` (which would round to another account's ID), is left out;
    - otherwise ends any older session in this browser, starts a new one and sends the browser to `/admin`. When Redis fails at this step it goes to `/admin?error=server` instead, logged as an error rather than a refused sign-in.

The redirect URI is always `https://www.trackdown.nl/admin/auth/callback` in Production, the one the OAuth app names. GitHub sends the browser back to that host, which never sees a `__Host-` cookie set on another, so `/admin/login` on any other Production host (the deployment's `*.vercel.app` address) first redirects to `https://www.trackdown.nl/admin/login`. Elsewhere the redirect URI is the request's own origin. A missing client ID or secret sends `/admin/login` to `/admin?error=unavailable`.

Sign-in, callback and sign-out share a rate limit of 20 a minute per IP, answered `429` with `Retry-After`.

## Sessions

- A session is 32 random bytes (base64url) in the `__Host-trackdown-admin` cookie: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, `Max-Age` seven days.
- It points to `session:{id}` in Redis, a JSON record of the GitHub ID, the login and when it began, with a seven-day TTL. A session does not slide: it ends seven days after sign-in, and Redis drops it on its own.
- Every request that reads a session checks the allowlist again, so taking an ID out of `TRACKDOWN_ADMIN_GITHUB_IDS` (and redeploying, since a changed variable reaches only new deploys) revokes access at once. The session is then deleted, so putting the ID back does not revive it.
- A cookie that is not 43 base64url characters is ignored without asking Redis.

A local development server over plain `http://` cannot set a `Secure` cookie in every browser (Safari refuses one from `http://localhost`), so there the cookies drop `Secure` and the `__Host-` prefix and are named `trackdown-admin` and `trackdown-admin-oauth`. On a Vercel Production or Preview deployment (`VERCEL_ENV` is `production` or `preview`) or over https they always have both. `VERCEL_ENV=development`, which `vercel env pull` writes into a local `.env`, does not count as Vercel.

### Signing out

The admin page's **Sign out** is a form that posts to `POST /admin/logout`. It deletes `session:{id}` from Redis, clears the cookie and goes back to `/admin`. A post from another site (`Sec-Fetch-Site` other than `same-origin`, or else an `Origin` that is not the site's) is refused with `403`, so no other page can sign a maintainer out. When Redis cannot delete the session, the cookie stays and the browser goes to `/admin?error=signout`, which says sign-out did not finish: clearing only the cookie would look signed out while the session stayed valid for the rest of its seven days.

## The admin API

Routes under `/api/admin/*` answer in the [API's error format](api.md#errors), but they are not part of the public API: `openapi.json` leaves them out (a unit test checks), they take no client key, and App Attest does not apply. `adminGuarded` in `src/lib/admin/admin-api.ts` puts each handler behind these checks, in order:

1. `cross_origin` (403) for a browser call from another origin.
2. `not_found` (404) while the admin area is off.
3. `rate_limited` (429) past 120 calls a minute per IP.
4. `unknown_client` (401, with `WWW-Authenticate: Bearer`) without either credential below. The refusal is logged once a minute per IP, so a scanner shows up without flooding the logs.

A call is an admin's when it carries:

- `Authorization: Bearer $TRACKDOWN_ADMIN_TOKEN`, for scripts such as the trackdown-data deploy. The token is compared in constant time; while the variable is unset no token is accepted. A call with an `Authorization` header is judged on it alone, so a wrong token is refused even next to a valid session cookie.
- Or a session cookie whose account is still on the allowlist.

| Operation                | What it answers                                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/admin/session` | Who the API takes the caller for: `{ "admin": { "kind": "token" } }` or `{ "admin": { "kind": "session", "githubId", "login", "dev" } }`. Any other method is `405`. |
| Any other path           | `not_found`, once the caller is an admin; `401` before that.                                                                                                         |

Every answer is `Cache-Control: no-store` and `X-Robots-Tag: noindex`.

```bash
curl -H "Authorization: Bearer $TRACKDOWN_ADMIN_TOKEN" https://www.trackdown.nl/api/admin/session
```

## The admin page

`/admin` (`src/routes/admin/index.tsx`, `src/components/admin/admin-page.tsx`) reads its state from `getAdminStatusFn` on every visit: off, signed out, or signed in as whom. A sign-in error from the callback arrives as `?error=denied|failed|unavailable|server` and shows above the button to anyone not signed in; a failed sign-out arrives as `?error=signout` and shows only to a signed-in admin. An unknown value is dropped. The page is in English whatever the site's language (only maintainers see it), marked `lang="en"`.

Neither the page nor the sign-in routes are indexed or kept: the page carries `<meta name="robots" content="noindex, nofollow">`, and it and every sign-in answer send `X-Robots-Tag: noindex, nofollow` and `Cache-Control: private, no-store`. None of them is in the sitemap ([seo.md](seo.md#sitemap)).

## Local development

There are two ways in on a development server:

- **The local development sign-in.** Set `TRACKDOWN_ADMIN_DEV_LOGIN=true` in `.env.local` and open http://localhost:3000/admin. **Sign in with GitHub** then signs in as `local-dev` straight away, without GitHub, and keeps the session in the development server's memory when Redis is not configured (a restart signs out). It works only when all of these hold, checked on every request, so it cannot work in Production even if the variable were set there:
    - the server is Vite's development server (`import.meta.env.DEV`; never true in a build);
    - `VERCEL_ENV` is neither `production` nor `preview`;
    - `TRACKDOWN_ADMIN_DEV_LOGIN` is exactly `true`.

    A development session stops working the moment any of them stops holding.

- **Real GitHub sign-in.** With the optional `Trackdown admin (dev)` OAuth app, whose callback is `http://localhost:3000/admin/auth/callback`, set its client ID and secret, your GitHub ID in `TRACKDOWN_ADMIN_GITHUB_IDS`, and a development Redis in `UPSTASH_REDIS_REST_*`, and leave `TRACKDOWN_ADMIN_DEV_LOGIN` unset. GitHub allows one callback host per OAuth app, so the production app cannot be used locally.

Your GitHub user ID is `id` in `https://api.github.com/users/<login>`.

## Privacy

Only maintainers who sign in get the admin cookies, and Redis holds only their own GitHub ID and login, so the privacy policy, which is about players, does not change. Logs record that a sign-in succeeded or was refused and why (`admin_oauth_failed`, `admin_not_allowed`, `admin_unauthenticated`), never the GitHub ID, the login, the code or the state ([logging.md](logging.md)).

## Tests

- `src/lib/admin/admin-session.test.ts`: the cookie's attributes (also with `VERCEL_ENV=development`), `session:{id}` and its seven-day TTL, expiry, revocation when an ID leaves the allowlist, allowlist IDs past the safe integer range, and the development session turning off.
- `src/lib/admin/admin-sign-in.test.ts`: the authorize URL's state and PKCE challenge, the callback's allowlist with GitHub's endpoints stubbed, a mismatched state, a refused code, a Redis failure, a sign-in started on another Production host, the rate limit, sign-out and a failed sign-out, and the development sign-in refused in Production.
- `src/lib/admin/admin-api.test.ts`: bearer auth (right, wrong, another scheme, unset token), the session cookie, refusals logged once a minute, cross-origin calls, off without a store, and `405`.

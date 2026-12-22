# SEO and link previews

Every page describes itself to search engines and to the apps that preview a shared link: its title, description, canonical URL, the same page in the other language and a share image. A preview never gives the answer away: it names the puzzle's number, never a station. `src/lib/seo.ts` builds the tags; `src/lib/seo.test.ts` covers it.

## A page's tags

Every page route returns `seo()` from its `head()`:

```ts
export const Route = createFileRoute("/hoe-te-spelen")({
    head: ({ match }) =>
        seo({
            title: m["howToPlay.pageTitle"](),
            description: m["seo.howToPlayDescription"](),
            path: match.pathname,
        }),
    component: HowToPlayPage,
});
```

`path` is the route match's `pathname`, which has no locale prefix (the router's rewrite strips it, see [i18n.md](i18n.md#locale-routing)). An index route such as `/nl/archief/` keeps a trailing slash in it, which `seo()` drops. The locale defaults to the current one. Title and description are Paraglide messages, so each language gets its own. A route whose `head()` reads its loader's data sets `head` after `loader`, so the data keeps its type.

`seo()` returns:

- **Title** (the document's whole title, such as "Archief · Trackdown") and the meta description.
- **Canonical URL** on `https://www.trackdown.nl` in the page's language: `https://www.trackdown.nl/nl`, `https://www.trackdown.nl/en/nl`. It never carries the query string, and it points at that address whichever host serves the page (`siteOrigin`, `src/lib/site-origin.ts`). The site lives on the `www` host: the bare `https://trackdown.nl` answers every request with a permanent redirect (`308`) to `www`, set in the Vercel project's domain settings, not in code. A canonical URL on the bare domain would point at a redirect, which search engines read as a conflicting signal.
- **Language alternates**: a `<link rel="alternate" hreflang>` for `nl`, `en`, `de`, `fr` and `x-default` (the Dutch page, the base locale's). Every language version lists the same five (`languageAlternates()`).
- **Open Graph**: `og:site_name`, `og:type` `website`, `og:url`, `og:title`, `og:description`, `og:locale` (`nl_NL`, `en_GB`, `de_DE`, `fr_FR`) with the other languages as `og:locale:alternate`, and `og:image` with its alt text and size.
- **Twitter**: a `summary_large_image` card with the same title, description and image.

| Page | Title | Description |
| --- | --- | --- |
| A network's game, `/{network}` | `seo.gameTitle`: "Trackdown NL · Puzzel 142" | `seo.gameDescription`, with the number |
| The archive, `/{network}/archief` | `archive.pageTitle` | `seo.archiveDescription` |
| An archive puzzle, `/{network}/archief/{number}` | `archive.puzzlePageTitle` | `seo.archivePuzzleDescription`, with the number |
| How to play, `/hoe-te-spelen` | `howToPlay.pageTitle` | `seo.howToPlayDescription` |
| About, `/over` | `about.pageTitle` | `seo.aboutDescription` |
| Privacy policy, `/privacy` | `privacy.pageTitle` | `seo.privacyDescription` |
| Terms of use, `/voorwaarden` | `terms.pageTitle` | `seo.termsDescription` |

The game page's loader returns today's puzzle number for its head. The puzzle the loader reads (`todayPuzzle`) never carries the station, so the head cannot name it.

The root route (`src/routes/__root.tsx`) sets the defaults a page without `seo()` falls back on, such as the not-found and error pages: the title "Trackdown" and the site description (`seo.description`), without a canonical URL or alternates. `/` has no tags of its own: it redirects to a network's game ([network-picker.md](network-picker.md)).

`src/router.test.tsx` checks the rendered game page: its title and `og:title` with the puzzle number, the share image, the canonical URL, the English alternate and the favicon.

## Share image

Every page shares `public/og-image.png`: the logo's line mark and the "Trackdown" wordmark on the page background, with `trackdown.nl` below, 1200 by 630 pixels, the size Open Graph and Twitter crop to. It is the same in both languages and shows no puzzle, so it can never show an answer; the title carries the puzzle's number. Its alt text is `seo.imageAlt`.

## Icons

The root route links the site's icons, all in `public/` and drawn from the logo's line mark (`LogoMark`, [site-shell.md](site-shell.md#header)) in light colours on a dark tile, so it reads on light and dark browser chrome:

| File | What for |
| --- | --- |
| `favicon.svg` | The tab icon in browsers that take SVG. The source of the others. |
| `favicon.ico` | 32 and 16 pixel PNGs, for browsers and tools that ask for `/favicon.ico`. |
| `apple-touch-icon.png` | 180 pixels, full bleed: iOS rounds the corners itself. |
| `icon-192.png`, `icon-512.png` | The web app manifest's icons. |
| `manifest.webmanifest` | Name, colours and icons for "Add to home screen". Linked with `crossOrigin="use-credentials"` so Vercel Preview Deployment Protection sends the same-origin auth cookie instead of redirecting to `vercel.com/sso-api`. |

`theme-color` follows the hero ground at the top of every page ([design-system.md](design-system.md#the-hero-ground)): `#ffc629` in light mode, `#221a70` in dark mode. The manifest's colours are the light one.

The PNGs and the ICO are renders of `favicon.svg` (and of the share image's SVG) with [resvg](https://github.com/RazrFalcon/resvg) and the Barlow fonts' TTFs. After changing the mark, render them again at the sizes above.

## Sitemap and robots.txt

### iOS universal links

`public/.well-known/apple-app-site-association` associates `www.trackdown.nl` with
`CN495B7KTS.nl.trackdown.Trackdown` (the iOS app's Team ID and bundle identifier).
It lists only the game and archive paths (`/{network}`, `/{network}/archief`,
`/{network}/archief/*`) for the networks the iOS app plays (`nl`, `gb`, `lu`,
`ret`), in Dutch (no prefix) and under `/en`, `/de` and `/fr`. Legal pages,
consent, `/api/` and networks the app does not yet play (such as `be`) stay web
links rather than matching broad locale wildcards. The app's link parser
(`PuzzleLink`) must strip each locale prefix before it reads the network, so a
locale added here needs the app to know it too. A network added to the site
stays a web link until the app plays it: add its game and archive paths across
all locales here once an app release supports it.

Nitro's exact route rule in `vite.config.ts` sets `Content-Type: application/json`
for this extensionless static file on Node and Vercel. Static serving bypasses
locale routing, so the HTTPS URL `/.well-known/apple-app-site-association` returns
the file directly without a redirect. Keep the identifiers in sync with the iOS
app's signing configuration and its `applinks:www.trackdown.nl` entitlement.

Only the `www` host can verify. The bare `trackdown.nl` redirects every request
to `www`, this file included, and Apple does not follow redirects when it fetches
it, so `applinks:trackdown.nl` never verifies and a link on the bare domain opens
in Safari, not the app. Every link the site hands out, such as the share text's
([share.md](share.md)), is therefore on `www`.

After deploying to production, check the origin and Apple's CDN:

```sh
curl -i https://www.trackdown.nl/.well-known/apple-app-site-association
curl -i https://app-site-association.cdn-apple.com/a/v1/www.trackdown.nl
```

Both must return HTTP 200 and the association JSON with the app identifier and
paths above; the origin must return `application/json` without a `Location`
header. A CDN error or stale response means verification is still pending.
Apple may take up to 24 hours to fetch the file. See Apple's
[associated domains guide](https://developer.apple.com/documentation/xcode/supporting-associated-domains)
and [universal link debugging guide](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links).

### Sitemap

`/sitemap.xml` (`src/routes/sitemap[.]xml.ts`, `src/lib/sitemap.ts`) lists every network's game and archive, How to play, About, Privacy and Terms, in Dutch, English, German and French: one `<url>` per page and language. Each lists the page's language versions as `xhtml:link` alternates, the same `nl`, `en`, `de`, `fr` and `x-default` its head lists, from the same `languageAlternates()`. An archive's puzzles are not listed; the archive links to each. A new network is listed as soon as it joins `networkIds` ([network-picker.md](network-picker.md)).

### robots.txt

`/robots.txt` (`src/routes/robots[.]txt.ts`) lets every crawler read the pages, keeps it out of the REST API (`/api/`), the server functions the pages call (`/_serverFn/`) and the cookie banner's form (`/consent`), and points to `https://www.trackdown.nl/sitemap.xml`.

After a change of `siteOrigin`, check the live files and resubmit the sitemap in Google Search Console, under the property for that origin:

```sh
curl -s https://www.trackdown.nl/robots.txt | grep Sitemap
curl -s https://www.trackdown.nl/sitemap.xml | head
curl -sI https://trackdown.nl/nl | grep -i -e '^HTTP' -e '^location'
```

The first two must name only `https://www.trackdown.nl` addresses; the last must answer `308` with `Location: https://www.trackdown.nl/nl`.

`robots.txt` stops a crawler reading the API, not a search engine listing a URL it found elsewhere. Every API answer, errors included, therefore carries `X-Robots-Tag: noindex` (`jsonResponse` in `src/lib/api/rest.ts`, [api.md](api.md)).

The admin area (`/admin` and its sign-in routes) is not in the sitemap and is never indexed: the page carries `<meta name="robots" content="noindex, nofollow">` and it and the sign-in routes send `X-Robots-Tag: noindex, nofollow`. `robots.txt` does not name it, so a crawler that finds the URL reads the `noindex` rather than listing a page it may not open, and the file does not point anyone at it ([admin.md](admin.md#the-admin-page)).

Previews and the `vercel.app` address sit behind Vercel Authentication ([deploy.md](deploy.md#the-vercel-project)), so crawlers never reach them.

# Design system

Trackdown looks like a model railway: a signal-yellow table by day, an indigo one by night, with the game played out on it in 3D ([railway.md](railway.md)). The hero carries all of that; everything below it is quiet, so the trips are easy to read. The logo, the line colours, the fonts and the trip line come from the Trackdown design canvas, which the iOS app shares.

The tokens live in `src/styles.css`, and Tailwind exposes them as utilities. A page that sticks to the utilities below cannot drift from the design.

## Colour

`src/styles.css` declares the colours as `--td-*` custom properties on `:root`, and declares them again for dark mode. The shadcn/ui roles (`--background`, `--primary`, …) point at them, so every shadcn component is dressed in the design.

| Token | Light | Dark | Utility | Use |
| --- | --- | --- | --- | --- |
| `bg` | `#F8F8FD` | `#100D2B` | `bg-background` | The page below the hero |
| `surface` | `#FFFFFF` | `#1A1642` | `bg-surface`, `bg-card`, `bg-popover` | The guess input, the suggestion list, the mystery bar |
| `rule` | `#D6D5E8` | `#322C66` | `border-border`, `border-rule` | Hairlines between guesses, above the footer |
| `ink` | `#17133F` | `#F2F0FF` | `text-foreground`, `text-ink`, `border-input` | Text, guess dots, the input's and picker's border |
| `muted` | `#4B4870` | `#B2ADD9` | `text-muted-foreground` | Secondary text: summaries, axis labels |
| `soft` | `#ECEBF7` | `#262057` | `bg-soft`, `bg-muted`, `bg-accent`, `bg-secondary` | The highlighted suggestion |
| `empty` | `#BBB9D6` | `#544D8C` | `bg-empty`, `border-empty` | Guesses not yet made in the progress dots |
| `grid` | `#E0DFF0` | `#241F52` | `bg-grid` | The time grid behind the trip lines |
| `line-1` | `#2F45D8` | `#8E9DFF` | `bg-line-1` | First train |
| `line-2` | `#B8236F` | `#F27AB6` | `bg-line-2` | After the first change |
| `line-3` | `#0B7F5A` | `#4FD3A0` | `bg-line-3` | After the second change |
| `on-line` | `#FFFFFF` | `#100D2B` | `text-on-line` | Ride times inside a line |
| `action` | `#17133F` | `#FFC629` | `bg-primary`, `bg-action` | The Guess button |
| `on-action` | `#FFFFFF` | `#17133F` | `text-primary-foreground`, `text-on-action` | Its label |
| `hero` | `#FFC629` | `#221A70` | `hero-ground` | The header and the hero |
| `hero-muted` | `#3D3560` | `#C5C0F0` | `text-muted-foreground` in the hero | The date and the lead |
| `hero-soft` | `#FFDC7A` | `#352B92` | `bg-soft`, `bg-accent`, … in the hero | A hovered button |
| `hero-rule` | `#A87A00` | `#6A60C4` | `border-border` in the hero | The slashes of the language switch |

### The hero ground

`.hero-ground` is the yellow or indigo under the header and the top of every page ([site-shell.md](site-shell.md#the-hero)). It redeclares the roles that differ there (`--background`, `--muted-foreground`, `--accent`, `--border`, …), so a component inside it keeps its usual utilities: `text-muted-foreground` is `hero-muted` there. Use it for the header and one hero per page, not for panels further down.

The design's `muted` is a text colour, while shadcn's `muted` is a tint. So the design's `muted` is `text-muted-foreground`, and `bg-muted` is the design's `soft`. There is no `text-muted` for secondary text.

The suggestion list's shadow is `shadow-popover` (`0 16px 40px`, ink at 14% in light, black at 50% in dark).

```tsx
// Do
<p className="text-muted-foreground">…</p>
<span className="bg-line-2 text-on-line">17m</span>
// Don't: raw colours, which skip dark mode
<p className="text-[#4B4870]">…</p>
```

### The glass

`.railway-glass` is the one translucent ground: `bg` at 80% (`--td-glass`) over the blurred model railway, on the game and How to play ([railway.md](railway.md#the-stage)). Use it only over the railway. Panels elsewhere are `surface` or `soft`.

### The three line colours are for trips only

`line-1`, `line-2` and `line-3` colour the train segments of a trip, in order of the changes. They are not status, brand or decoration colours. The one exception is the logo, which the design draws in `line-1` and `line-2`.

### Dark mode

Dark mode follows the operating system (`prefers-color-scheme`) until the player toggles the header’s “Dark mode” button. That saves `light` or `dark` in `localStorage` under `trackdown:theme:v1`, overriding the system across visits. With no saved choice, live system changes update the page; another tab’s saved choice also updates it. Invalid or unreadable storage falls back to the system. If writing storage fails, the override lasts for the current visit.

`src/lib/theme.ts` supplies a small, synchronous inline script. `RootDocument` puts it in the head with TanStack Router's `ScriptOnce`. React moves the stylesheet ahead of it, but both come before the body, so the first paint already uses the correct palette. `ScriptOnce` gives it the response's Content-Security-Policy nonce and removes the element once it has run, so hydration has nothing to match ([errors-and-headers.md](errors-and-headers.md#content-security-policy)). It sets `data-theme` to the resolved theme and `data-theme-preference` to `system`, `light` or `dark` on `<html>`. The `<html>` element suppresses the expected hydration differences from these client-set attributes; the server and first client render of the button agree, then `useSyncExternalStore` reads the resolved theme. The icons follow CSS immediately. No theme request or cookie is needed. Without JavaScript the CSS media query still follows the system.

The `dark:` variant uses `data-theme="dark"`; a component rarely needs it because the colour tokens switch together. The override button reuses the header's 44px icon-button style.

`src/components/layout/theme-toggle.test.tsx` executes the exact head script and checks both system themes, saved overrides, invalid/blocked storage, live system changes, persistence, cross-tab changes, keyboard use, hydration without mismatches and both languages. `src/router.test.tsx` checks that the script is sent in the head, before the body. The contrast tests also check that the no-JavaScript dark palette stays identical.

### Contrast

Every text colour passes 4.5:1 on every ground the design sets it on, in both modes. `src/lib/theme-contrast.test.ts` reads the values from `src/styles.css` and fails `bun run test` if a pair drops below that. The pairs are ink, muted, line 1 and the error red on bg, surface and soft, on-line on each line, on-action on action, bg on ink ("Today" in the archive), ink and hero-muted on hero and hero-soft, the error red on hero, and hero on ink (the `NL` chip). Ink, muted, hero-muted and the error red are also checked on [the glass](#the-glass) with black and with white behind it, the worst it can lie over, and the focus ring there at 3:1. A new text colour, or a new ground for one, goes into that list.

The lowest pairs are on-line on `line-3` and the error red on hero in light (5.0:1), and line 1 on `soft` in dark (5.9:1).

## Typography

Both fonts are self-hosted through `@fontsource` (`@fontsource/barlow`, `@fontsource/barlow-condensed`), imported at the top of `src/styles.css`. Vite bundles the font files, so the site makes no request to Google Fonts. Each weight's CSS covers the Latin, Latin Extended and Vietnamese subsets by `unicode-range`; a browser downloads only the subsets a page uses. The root route preloads the Latin file of every weight, and until they arrive the text is drawn in a fallback scaled to Barlow's metrics ("Barlow Fallback", "Barlow Condensed Fallback"), so nothing moves when Barlow swaps in ([accessibility.md](accessibility.md#fonts)). A new weight needs its preload in `src/lib/font-preloads.ts` and its fallback face in `src/styles.css`.

| Family | Utility | Weights | Use |
| --- | --- | --- | --- |
| Barlow | `font-sans` (the body's default) | 400, 500, 600, 700, 800 | Body, UI, times, labels |
| Barlow Condensed | `font-condensed` | 700, 800 | Station names (700), the wordmark, page titles and section headings (800) |

Titles are set large and tight: a page's `h1` grows with the width up to 104px (112px for the answer) at a line height under 0.9, and the headings of the sections below the hero are 40px.

The body sets `tabular-nums`, so times in a column line up, as the design draws them.

## Shape

`--radius` is 12px; the scale gives 8px (`rounded-sm`), 10px for buttons and list options (`rounded-md`), 12px (`rounded-lg`) and 16px for the input and plates (`rounded-xl`). The network picker and chips are pills (`rounded-full`). See [getting-started.md](getting-started.md#shadcnui) for the sizes of controls.

## Defaults for what the design does not draw

| What | Default | Why |
| --- | --- | --- |
| Focus ring (`ring`) | `line-1`, a 3px `:focus-visible` outline 3px off the element ([site-shell.md](site-shell.md#focus-ring)) | The brand sheet's link colour; it passes 3:1 against bg, surface and hero in both modes |
| Links in running text | `line-1` | The same; it passes 4.5:1 on every ground |
| Errors (`destructive`) | `#A01C12` light, `#FF9C8E` dark | The design has no error state; both pass 4.5:1 on bg, surface, soft and hero |
| Disabled controls | shadcn's `opacity-50` | Disabled text is exempt from contrast rules |
| Secondary buttons | `bg-secondary` (`soft`), ink text | The same tint as the highlighted suggestion |

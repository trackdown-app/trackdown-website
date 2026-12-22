# The model railway

The game is played out on a 3D model railway in the hero of the game page ([game.md](game.md#the-hero)) and of How to play ([how-to-play.md](how-to-play.md)). A crate marked "?" stands over the mystery station. Six tracks run into it, one per guess. Each guess sends its trains down its own track towards the crate, and once the game is over the crate lifts off.

`RailwayView` (`src/components/railway/railway-view.tsx`) puts it on a page: give it the network, the guesses and the game's status. It is a drawing only, hidden from screen readers (`aria-hidden`) and without controls: the guess list and the live region say the same in words ([guess-list.md](guess-list.md#screen-readers)).

## What it may show

`railwayState` (`src/lib/railway/railway-state.ts`) works out what the railway shows from what the guess list has, and nothing else. So the drawing cannot give the station away: an unknown change is a platform with a "?", and the station under the crate is the same model for every puzzle.

## The tracks

`railwayTrips` (`src/lib/railway/railway-layout.ts`) lays a trip on its track:

- **Length is time**, on the guess list's own scale (`boardMinutes`). A shorter trip starts closer to the crate.
- **A ride** is a bed in its line's colour with a train on it, in `line-1`, `line-2` and `line-3` in the order of the changes, as on the trip line.
- **A change** is a round platform between two rides, with a "?" while its station is unknown.
- **The guess** is the dot where the trip starts.
- **The gantries** stand at the time grid's marks (`gridMarks`), measured from where the trips end.
- **The correct guess** has no trip. Its station is the one in the crate.

A ride or change too short to see gets a least length, so the railway is approximate; the guess list below it is the exact reading.

## Movement

| When | What moves |
| --- | --- |
| The page opens | The tracks run out, the crate drops on and the trees and houses pop up, once, in about 1.5s. Kept guesses are simply there. |
| A guess | Its trains leave the dot one after the other and the platforms rise as they pass, 0.7 to 2.3s with the trip's length. |
| The game is over | The crate tugs, lifts and flies off, and the station's clock tower rises. Only a win throws paper. |
| Another network or puzzle | Nothing. What was still moving ends at once, and the other game is simply there: its trains are not sent again and a finished one is not celebrated twice. `RailwayState.puzzle` tells the games apart. |
| A mouse moves over the page | The table turns a few degrees with it, and back once the mouse leaves the window. Not for touch. |

Nothing moves on its own after that, and nothing loops. With `prefers-reduced-motion: reduce` every movement jumps to its end (`setStill` in `src/lib/railway/timeline.ts`) and the table does not turn.

A frame is drawn only when something changed; at rest the railway costs nothing. A movement goes on by at most 60ms per frame, so a slow device plays it slower rather than skipping it. When the browser took the WebGL context away and gives it back (`webglcontextrestored`), one frame is asked for too, or the railway would stay blank.

## The worker

three.js runs in a web worker (`src/lib/railway/railway.worker.ts`) that draws on an `OffscreenCanvas`, so building the scene never holds up typing a guess. `startRailway` (`src/lib/railway/start-railway.ts`) makes the canvas and the worker once the page has loaded and is idle, and tells it about the host's size, the screen's pixel density, the theme, the motion preference, the pointer and the state (`railway-messages.ts`). The page itself never imports three.js: keep every `import … from "three"` behind the worker.

The worker asks for WebGL first and imports the scene, and three.js with it, only when it gets it. So a browser that cannot draw the railway downloads its still picture and not three.js. That import needs a module worker, `worker.format: "es"` in `vite.config.ts`. Messages that arrive while the scene loads wait for it.

The worker is a script of the site's own, so the Content-Security-Policy's `script-src 'self'` covers it ([errors-and-headers.md](errors-and-headers.md#content-security-policy)). What it adds to the download is in [accessibility.md](accessibility.md#the-budgets).

Once the first state is set, the host carries `data-railway="ready"`.

## The stage

The railway stays where it is while the page scrolls, and the guesses slide over it on a pane of frosted glass. `RailwayStage` (`src/components/railway/railway-stage.tsx`) is the `main` of both pages that have the railway: a grid of one column (`.railway-stage` in `src/styles.css`) with the railway `position: sticky` at the top of the screen. There is no scroll script. The title, and on a desktop the search, scroll away as on any page, so nothing is ever hidden behind something that stays.

- **On a phone** the glass starts right below the railway and carries the search, the buttons and everything after them.
- **From 1024px** it carries what is below the hero, across the whole page. Before the first guess there is nothing there, and no glass.
- **From 1200px** it is a pane of 1160px, 64px wider than the text on each side, with the railway in clear view beside it.

`.railway-glass` is `bg` at 80% (`--td-glass`) over a blur of 22px. Text on it passes its contrast over any colour at all, which `src/lib/theme-contrast.test.ts` checks; do not make it thinner without that test. By night `--td-glass-light` brightens what shines through, or the dark models would not show. A browser without `backdrop-filter` and a reader who asks for less transparency (`prefers-reduced-transparency: reduce`) get plain `bg`.

## The camera

`placeCamera` in `src/lib/railway/railway-scene.ts` keeps the crate and the longest trip in view at any size. On a phone the railway takes the whole width below the title. From 1024px it fills the hero behind the text and takes the right 68% of the width, up to a page of 1440px, and stays below the header. `src/components/game/hero-layout.ts` is the page's side of the same agreement; change them together.

## Day and night

The railway follows the theme ([design-system.md](design-system.md#dark-mode)). A worker cannot read the page's custom properties, so `src/lib/railway/railway-materials.ts` holds its colours for day and night, after the design's tokens. The ground is not drawn, only the shadows on it: the hero's own yellow or indigo shows through. At night the windows, the clock and the gantries' lamps are lit.

## The models

Every model is built from basic shapes in `src/lib/railway/railway-models.ts`: the crate, the station, the tracks, the trains, the platforms, the gantries, the trees and the houses. There are no model or texture files to load.

## The still picture

A browser without `OffscreenCanvas` or WebGL, or with WebGL only in software, gets a picture of the railway instead (`.railway-still` in `src/styles.css`): the crate, or the open station once the game is over, by day or by night. The four pictures in `src/assets/railway/` are 130 to 170 KB each, downloaded only then and only the one shown. They show no trips.

They are renders of the scene itself, on a transparent ground, 900 pixels wide, faded out at the left. After changing a model or a colour, render them again.

## Tests

- `src/lib/railway/railway-layout.test.ts` covers where trips lie: the scale, the least lengths, the colours and the unknown changes.
- `src/lib/railway/timeline.test.ts` covers the movements' clock and reduced motion.
- `src/lib/railway/start-railway.test.ts` covers what the page tells the worker when the mouse leaves and the pixel density changes.

The drawing itself has no automated test. Look at it in a browser after changing it, by day and by night, on a phone and on a desktop.

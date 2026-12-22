import { shellContainer } from "@/components/layout/shell-container";

// The game's hero (docs/game.md#the-hero): on a phone the title, the railway
// and the controls below each other; from `lg` the railway fills the whole
// hero, header included, and the title and controls lie on its empty ground.

export const heroGround =
    "hero-ground relative flex flex-col lg:min-h-[min(760px,calc(100svh-84px))]";

/** The day and the question or the answer. */
export const heroTitle = `${shellContainer} relative z-1 order-1 pt-3 lg:pt-8`;

/**
 * The railway: as wide as the page, its height by its width on a phone. From
 * `lg` it fades out behind the header, so the crate never crosses the links
 * on its way down or up.
 */
export const heroRailway =
    "relative order-2 h-[84vw] max-h-[520px] lg:absolute lg:inset-x-0 lg:-top-21 lg:bottom-0 lg:h-auto lg:max-h-none lg:[mask-image:linear-gradient(transparent_64px,#000_96px)]";

/** The search or the buttons, and what follows them. */
export const heroActions = `${shellContainer} relative z-1 order-3 mt-4 pb-9 lg:mt-8 lg:pb-14`;

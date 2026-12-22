import { shellContainer } from "@/components/layout/shell-container";

// Where the parts of a page with the model railway go in `RailwayStage`'s grid
// (docs/railway.md#the-stage): on a phone the title, the railway, the controls
// and the content below each other; from `lg` the railway fills the whole
// hero, header included, and the title and controls lie on its empty ground.

/** The day and the question or the answer. */
export const heroTitle = `${shellContainer} hero-ground relative z-2 col-start-1 row-start-1 bg-transparent pt-3 pb-4 lg:pt-8 lg:pb-0`;

/**
 * The railway, which sticks to the top of the screen: as wide as the page, its
 * height by its width on a phone. From `lg` it fades out behind the header, so
 * the crate never crosses the links on its way down or up.
 */
export const heroRailway =
    "sticky top-0 z-0 col-start-1 row-start-2 row-end-5 h-[84vw] max-h-[520px] self-start lg:row-start-1 lg:-mt-21 lg:h-[min(844px,100svh)] lg:max-h-none lg:[mask-image:linear-gradient(transparent_64px,#000_96px)]";

/** The search or the buttons, and what follows them. On the glass on a phone. */
export const heroActions = `${shellContainer} hero-ground relative z-2 col-start-1 row-start-3 self-start bg-transparent pb-4 lg:mt-8 lg:pb-14`;

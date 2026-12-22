import type { ReactNode } from "react";
import { shellContainer } from "@/components/layout/shell-container";
import { cn } from "@/lib/utils";

type RailwayStageProps = {
    /**
     * What lies on the hero ground: elements with the `heroTitle` and
     * `heroActions` classes (`hero-layout.ts`).
     */
    hero: ReactNode;
    /** The `RailwayView`, with the `heroRailway` class. */
    railway: ReactNode;
    /** What slides over the railway on the glass; `null` for nothing yet. */
    children: ReactNode;
};

/**
 * A page with the model railway (docs/railway.md#the-stage). The railway stays
 * where it is while the page scrolls, and what is below the hero slides over
 * it on a pane of frosted glass.
 */
export function RailwayStage({ hero, railway, children }: RailwayStageProps) {
    const hasContent = children != null;
    return (
        <main className="railway-stage">
            {/* Holds the hero's height open beside the railway. */}
            <div
                aria-hidden="true"
                className="col-start-1 row-start-1 row-end-4 hidden lg:block lg:min-h-[min(760px,calc(100svh-84px))]"
            />
            {railway}
            {/* One pane behind the controls and the content, so there is no
                seam between them on a phone. As wide as the page until there is
                room for the railway beside it. */}
            <div
                aria-hidden="true"
                className={cn(
                    "railway-glass z-1 col-start-1 row-start-3 row-end-5 -mt-6 rounded-t-[28px] lg:row-start-4 lg:mt-0 min-[1200px]:mx-auto min-[1200px]:mb-12 min-[1200px]:w-[1160px] min-[1200px]:rounded-[32px]",
                    !hasContent && "lg:hidden",
                )}
            />
            {hero}
            {hasContent && (
                <div
                    className={cn(
                        shellContainer,
                        "relative z-2 col-start-1 row-start-4 pt-6 pb-14 lg:pt-12 min-[1200px]:mb-12",
                    )}
                >
                    {children}
                </div>
            )}
        </main>
    );
}

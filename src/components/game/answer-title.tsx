import type { Ref } from "react";
import { m } from "@/paraglide/messages";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

type AnswerTitleProps = {
    /** The line above the answer: how the game went. */
    outcome: string;
    /** The mystery station's name, once the reveal has answered. */
    station: string | null;
    /** The reveal did not answer: a line says so and offers to ask again. */
    failed: boolean;
    onRetry: () => void;
    /** The page's heading, the station, for moving focus to it. */
    headingRef?: Ref<HTMLHeadingElement>;
};

/**
 * The answer in the hero (docs/game.md#solved-and-missed): how it went, and
 * the mystery station as the page's heading. Until the reveal answers, a bar
 * holds the station's place.
 */
export function AnswerTitle({
    outcome,
    station,
    failed,
    onRetry,
    headingRef,
}: AnswerTitleProps) {
    return (
        // `ph-no-capture` keeps PostHog autocapture from recording the revealed
        // mystery station name.
        <div className="ph-no-capture flex flex-col gap-3">
            <p className="text-xl leading-snug font-semibold text-foreground">
                {outcome}
            </p>
            <h1
                ref={headingRef}
                tabIndex={-1}
                className="font-condensed text-[clamp(56px,8vw,112px)] lg:max-w-[6.4em] leading-[0.86] font-extrabold tracking-[-0.015em] wrap-break-word"
            >
                {station ?? (
                    <>
                        <span className="sr-only">
                            {failed
                                ? m["gameOver.failed"]()
                                : m["gameOver.loading"]()}
                        </span>
                        <span
                            aria-hidden="true"
                            className={cn(
                                "block h-[0.86em] w-[5em] max-w-full rounded-lg bg-foreground/15",
                                !failed && "motion-safe:animate-pulse",
                            )}
                        />
                    </>
                )}
            </h1>
            {failed && (
                <div
                    role="alert"
                    className="mt-2 flex flex-wrap items-center gap-4 text-base"
                >
                    <span>{m["gameOver.failed"]()}</span>
                    <Button variant="outline" onClick={onRetry}>
                        {m["gameOver.retry"]()}
                    </Button>
                </div>
            )}
        </div>
    );
}

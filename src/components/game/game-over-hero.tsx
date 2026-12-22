import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { m } from "@/paraglide/messages";
import { localizeHref } from "@/paraglide/runtime";
import { cn } from "@/lib/utils";
import { networkArchivePath } from "@/lib/site-paths";
import { AnswerTitle } from "@/components/game/answer-title";
import { ShareButton } from "@/components/game/share-button";
import { heroActions, heroTitle } from "@/components/game/hero-layout";
import { buttonVariants } from "@/components/ui/button";
import type { ShareNavigator } from "@/lib/game/share-result";
import type { GuessableStation } from "@/lib/game/schemas";
import { useFinishedGame } from "@/lib/game/use-finished-game";
import type { FinishedGame } from "@/lib/game/use-finished-game";

type GameOverHeroProps = FinishedGame & {
    /** The network's stations, to name the answer. */
    stations: readonly Pick<GuessableStation, "code" | "name">[];
    /** The puzzle's day, above the answer as it was above the question. */
    dateLine: ReactNode;
    /** A puzzle of the archive: the answer is not "today's". */
    archive: boolean;
    /** The guess that ended the game, when it was made on this page. */
    enteringGuess?: string | undefined;
    /** Where the result is shared; the browser's `navigator` unless a test hands its own. */
    shareTarget?: ShareNavigator | undefined;
};

/**
 * The finished game's hero (docs/game.md#solved-and-missed), beside the
 * railway with its crate lifted: the answer, and the buttons to share the
 * result and play an older puzzle.
 */
export function GameOverHero({
    puzzle,
    stations,
    guesses,
    status,
    dateLine,
    archive,
    enteringGuess,
    shareTarget,
}: GameOverHeroProps) {
    const { share, reveal } = useFinishedGame({ puzzle, guesses, status });
    const station =
        reveal.data == null
            ? null
            : (stations.find((candidate) => candidate.code === reveal.data.station)
                  ?.name ?? reveal.data.station);

    // The search the player just used is gone: move focus to the answer
    // once it is in, so a keyboard or screen reader carries on from there.
    const headingRef = useRef<HTMLHeadingElement>(null);
    const focused = useRef(false);
    const settled = station != null || reveal.isError;
    useEffect(() => {
        if (enteringGuess != null && settled && !focused.current) {
            focused.current = true;
            headingRef.current?.focus();
        }
    }, [enteringGuess, settled]);

    const outcome =
        status === "won"
            ? m["gameOver.won"]({
                  count: guesses.length,
                  total: puzzle.maxGuesses,
              })
            : m["gameOver.lost"]();

    return (
        <>
            <section
                aria-label={
                    archive ? m["gameOver.archiveLabel"]() : m["gameOver.label"]()
                }
                className={heroTitle}
            >
                {dateLine}
                <AnswerTitle
                    outcome={outcome}
                    station={station}
                    failed={reveal.isError}
                    onRetry={() => {
                        void reveal.refetch();
                    }}
                    headingRef={headingRef}
                />
            </section>
            <div className={cn(heroActions, "flex flex-wrap gap-3")}>
                <ShareButton
                    text={share}
                    target={shareTarget}
                    puzzle={{
                        network: puzzle.network,
                        puzzle_number: puzzle.number,
                        archive,
                    }}
                />
                <a
                    href={localizeHref(networkArchivePath(puzzle.network))}
                    className={cn(
                        buttonVariants({ variant: "outline", size: "lg" }),
                        "rounded-lg border-2 px-5.5",
                    )}
                >
                    {m["gameOver.olderPuzzle"]()}
                </a>
            </div>
        </>
    );
}

import { useMemo } from "react";
import { m } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import { cn } from "@/lib/utils";
import { shellContainer } from "@/components/layout/shell-container";
import { GameOverDetails } from "@/components/game/game-over-details";
import { GameOverHero } from "@/components/game/game-over-hero";
import { GameProgress } from "@/components/game/game-progress";
import { GuessList } from "@/components/game/guess-list";
import {
    heroActions,
    heroGround,
    heroRailway,
    heroTitle,
} from "@/components/game/hero-layout";
import { StationSearch } from "@/components/game/station-search";
import { RailwayView } from "@/components/railway/railway-view";
import { puzzleDateLabel } from "@/lib/game/puzzle-date-label";
import type { GameStore } from "@/lib/game/game-store";
import type { ShareNavigator } from "@/lib/game/share-result";
import type { StationOption } from "@/lib/game/station-search";
import type { TodayPuzzleOutput } from "@/lib/game/schemas";
import { spokenGuess } from "@/lib/game/trip-text";
import { useGame } from "@/lib/game/use-game";

type GamePageProps = {
    /**
     * The puzzle to play: the `todayPuzzle` operation's answer, or a puzzle
     * of the archive with the rules' `maxGuesses`.
     */
    puzzle: Pick<TodayPuzzleOutput, "network" | "number" | "date" | "maxGuesses">;
    /**
     * Played from the archive, after the puzzle's own day: the question is
     * in the past tense and the kept game does not count for the streak.
     */
    archive?: boolean;
    /** Every station a player can guess: the `stations` operation's answer. */
    stations: readonly StationOption[];
    /** Where the game is kept; the page's `localStorage` store unless a test hands its own. */
    store?: GameStore;
    /** Where a result is shared; the browser's `navigator` unless a test hands its own. */
    shareTarget?: ShareNavigator;
};

/**
 * The game (docs/game.md). In the hero the puzzle's day, the question, the
 * station search and the model railway that plays each guess out; below it
 * the progress dots and the guesses so far, newest first. The guesses
 * survive a reload on the same device. Once the game is over the railway's
 * crate lifts, the hero gives the answer (`GameOverHero`) and below it is how
 * the player got there and the result to share (`GameOverDetails`).
 */
export function GamePage({
    puzzle,
    stations,
    archive = false,
    store,
    shareTarget,
}: GamePageProps) {
    const game = useGame(puzzle, store, archive);
    const names = useMemo(
        () => new Map(stations.map((station) => [station.code, station.name])),
        [stations],
    );
    const guessed = useMemo(
        () => game.guesses.map((kept) => kept.guess),
        [game.guesses],
    );
    const dateLine = (
        <p className="mb-3 text-base text-muted-foreground lg:mb-5">
            {m["game.dateLine"]({
                date: puzzleDateLabel(puzzle.date, getLocale()),
                number: puzzle.number,
            })}
        </p>
    );

    return (
        <main className="flex flex-col pb-16">
            <div className={heroGround}>
                {game.status === "playing" ? (
                    <>
                        <div className={heroTitle}>
                            {dateLine}
                            <h1 className="max-w-[7em] font-condensed text-[clamp(48px,7.4vw,104px)] leading-[0.88] font-extrabold tracking-[-0.015em] max-lg:max-w-none">
                                {archive
                                    ? m["game.archiveTitle"]()
                                    : m["game.title"]()}
                            </h1>
                        </div>
                        <div className={heroActions}>
                            <div className="lg:max-w-[520px]">
                                <StationSearch
                                    stations={stations}
                                    guessed={guessed}
                                    guessNumber={game.guesses.length + 1}
                                    maxGuesses={puzzle.maxGuesses}
                                    onGuess={(station) => {
                                        game.guess(station.code);
                                    }}
                                />
                                {game.isError && (
                                    <p
                                        role="alert"
                                        className="mt-3 text-base font-medium text-destructive"
                                    >
                                        {m["game.guessFailed"]()}
                                    </p>
                                )}
                            </div>
                            <p className="mt-4 max-w-[30em] text-lg leading-normal text-muted-foreground lg:max-w-[19em]">
                                {m["game.intro"]()}
                            </p>
                        </div>
                    </>
                ) : (
                    <GameOverHero
                        puzzle={puzzle}
                        dateLine={dateLine}
                        archive={archive}
                        stations={stations}
                        guesses={game.guesses}
                        status={game.status}
                        enteringGuess={game.lastAnswer?.guess}
                        shareTarget={shareTarget}
                    />
                )}
                {/* The same railway before and after the last guess, so the
                    crate can lift. */}
                <RailwayView
                    network={puzzle.network}
                    guesses={game.guesses}
                    status={game.status}
                    className={heroRailway}
                />
            </div>
            <div className={cn(shellContainer, "pt-10")}>
                {game.status === "playing" ? (
                    <GuessList
                        network={puzzle.network}
                        guesses={game.guesses}
                        stations={stations}
                        enteringGuess={game.lastAnswer?.guess}
                        progress={
                            <GameProgress
                                guessCount={game.guesses.length}
                                maxGuesses={puzzle.maxGuesses}
                                status={game.status}
                            />
                        }
                    />
                ) : (
                    <GameOverDetails
                        puzzle={puzzle}
                        stations={stations}
                        guesses={game.guesses}
                        status={game.status}
                        enteringGuess={game.lastAnswer?.guess}
                        store={store}
                    />
                )}
            </div>
            {/* Reads out each guess made on this page, not the kept ones a
                reload shows. */}
            <p aria-live="polite" className="sr-only">
                {game.lastAnswer == null
                    ? ""
                    : spokenGuess(game.lastAnswer, game.guesses.length, names)}
            </p>
        </main>
    );
}

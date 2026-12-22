import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { revealQueryOptions } from "@/lib/game/reveal.queries";
import type { TodayPuzzleOutput } from "@/lib/game/schemas";
import { shareText } from "@/lib/game/share-text";
import type { ListedGuess } from "@/lib/game/trip-line";

/** A game that is over: its puzzle, its guesses and how it went. */
export type FinishedGame = {
    puzzle: Pick<TodayPuzzleOutput, "network" | "number" | "maxGuesses">;
    /** The finished game's guesses, oldest first, as kept. */
    guesses: readonly ListedGuess[];
    /** Found the station, or ran out of guesses. */
    status: "won" | "lost";
};

/**
 * What the finished game shows in its hero and below it. The answer only ever
 * comes from the `reveal` operation, asked once for both, once the game is
 * over; the shared text never needs it.
 */
export function useFinishedGame({ puzzle, guesses, status }: FinishedGame) {
    const share = shareText({
        network: puzzle.network,
        number: puzzle.number,
        maxGuesses: puzzle.maxGuesses,
        guesses,
        status,
    });
    const codes = useMemo(() => guesses.map((kept) => kept.guess), [guesses]);
    const reveal = useQuery(
        revealQueryOptions(puzzle.network, puzzle.number, codes),
    );
    return { share, reveal };
}

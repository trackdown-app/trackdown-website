import type { NetworkId } from "@/lib/data/networks";
import type { GameStatus } from "@/lib/game/game-state";
import { boardMinutes, boardScales, gridMarks } from "@/lib/game/trip-line";
import type { ListedGuess } from "@/lib/game/trip-line";
import { boardLength, portalGap, railwayTrips } from "@/lib/railway/railway-layout";
import type { RailwayState } from "@/lib/railway/railway-messages";

/**
 * What the railway shows for a game: the guess list's trips on the guess
 * list's scale, its time grid as gantries, and the crate on or off. It knows
 * no more than the list does, so it cannot give the station away. `number` is
 * the puzzle's, which tells one game at a network from the next.
 */
export function railwayState(
    network: NetworkId,
    number: number,
    guesses: readonly ListedGuess[],
    status: GameStatus,
): RailwayState {
    const scale = boardScales[network];
    const minutes = boardMinutes(guesses, scale);
    return {
        puzzle: `${network}:${number}`,
        trips: railwayTrips(guesses, minutes),
        // From where the trips end, so a trip reads right against them.
        gantries: gridMarks(minutes, scale.gridMinutes).map(
            (mark) => portalGap + (mark.percent / 100) * boardLength,
        ),
        open: status !== "playing",
        won: status === "won",
    };
}

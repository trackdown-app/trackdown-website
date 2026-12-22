import { rideLine } from "@/lib/game/trip-line";
import type { ListedGuess, TripLineRide } from "@/lib/game/trip-line";

// Where a guess's trip lies on the model railway (docs/railway.md#the-tracks).
// World units, the crate's front at x = 0 and the tracks running away from it
// to negative x. Holds no three.js, so the page can work the trips out and the
// tests can read them without a canvas.

/** How far from the crate a trip as long as the board's scale starts. */
export const boardLength = 21;

/** How many tracks run into the crate: one per guess a puzzle allows. */
export const trackCount = 6;

/** The distance between two tracks' centres. */
export const trackSpacing = 1.9;

/** How far the camera is turned from facing the crate's side, in radians. */
export const viewAzimuth = 0.86;

/** The room left between the crate and the last train's nose. */
export const portalGap = 0.5;

/** The least of a ride that shows: a short train still fits on it. */
const minRideLength = 1.5;
/** The least of a change: a round platform. */
const minChangeLength = 1.4;

/** One ride: its stretch of track, from the far end to the end near the crate. */
export type RailwayRide = {
    /** The trip's line colour, as on the guess list. */
    line: TripLineRide["line"];
    from: number;
    to: number;
};

/** One change: the platform between two rides. */
export type RailwayChange = {
    /** Its station is known, so the platform carries no question mark. */
    known: boolean;
    from: number;
    to: number;
};

/** One guess's trip on its own track. */
export type RailwayTrip = {
    /** The guessed station's code: a trip keeps its track and its trains. */
    key: string;
    /** Which track, from 0, the one nearest the viewer. */
    track: number;
    /** Where the guess is: the far end of the trip. */
    start: number;
    rides: RailwayRide[];
    changes: RailwayChange[];
};

/** A track's place across the railway. */
export function trackZ(track: number): number {
    return ((trackCount - 1) / 2 - track) * trackSpacing;
}

/**
 * The guesses' trips on their tracks, oldest first. Every trip shares the
 * board's scale (`boardMinutes`), so a shorter trip starts closer to the
 * crate. A ride or change too short to see takes the least length instead;
 * the guess list below the scene is the exact reading. The correct guess has
 * no trip: its station is the one in the crate.
 */
export function railwayTrips(
    guesses: readonly Pick<ListedGuess, "guess" | "steps">[],
    scaleMinutes: number,
): RailwayTrip[] {
    const perMinute = boardLength / scaleMinutes;
    return guesses.flatMap((guess, track) => {
        if (guess.steps.length === 0) {
            return [];
        }
        const rides: RailwayRide[] = [];
        const changes: RailwayChange[] = [];
        // From the crate outwards, so every trip ends at the same place.
        let near = -portalGap;
        const rideCount = guess.steps.filter((step) => step.kind === "ride").length;
        let rideIndex = rideCount;
        for (const step of [...guess.steps].reverse()) {
            const least = step.kind === "ride" ? minRideLength : minChangeLength;
            const from = near - Math.max(least, step.minutes * perMinute);
            if (step.kind === "ride") {
                rideIndex -= 1;
                rides.unshift({ line: rideLine(rideIndex), from, to: near });
            } else {
                changes.unshift({ known: step.station != null, from, to: near });
            }
            near = from;
        }
        return [{ key: guess.guess, track, start: near, rides, changes }];
    });
}

import type { RailwayTrip } from "@/lib/railway/railway-layout";

/** What the railway shows: the page works it out, the worker draws it. */
export type RailwayState = {
    /** Which game this is: another one is set out at rest, not played again. */
    puzzle: string;
    /** The guesses' trips, oldest first (`railwayTrips`). */
    trips: RailwayTrip[];
    /** Where the time gantries stand, as distances from the crate's front. */
    gantries: number[];
    /** The game is over: the crate is off the station. */
    open: boolean;
    /** The station was found, which the opening celebrates. */
    won: boolean;
};

/** The canvas's size in CSS pixels, and the screen's pixels per CSS pixel. */
export type RailwaySize = { width: number; height: number; pixelRatio: number };

/** What the page tells the worker (docs/railway.md#the-worker). */
export type RailwayMessage =
    | {
          type: "start";
          canvas: OffscreenCanvas;
          size: RailwaySize;
          dark: boolean;
          reducedMotion: boolean;
          state: RailwayState;
      }
    | { type: "size"; size: RailwaySize }
    | { type: "theme"; dark: boolean }
    | { type: "motion"; reduced: boolean }
    | { type: "state"; state: RailwayState }
    /** The pointer over the scene, from -1 to 1 on both axes; 0, 0 at rest. */
    | { type: "pointer"; x: number; y: number };

/** What the worker answers: it is drawing, or it cannot. */
export type RailwayReply = { type: "ready" } | { type: "failed" };

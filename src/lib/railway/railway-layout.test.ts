import { describe, expect, it } from "vitest";
import type { ListedGuess } from "@/lib/game/trip-line";
import {
    boardLength,
    portalGap,
    railwayTrips,
    trackCount,
    trackZ,
} from "@/lib/railway/railway-layout";
import { railwayState } from "@/lib/railway/railway-state";

function trip(
    guess: string,
    before: number,
    change: number,
    after: number,
): ListedGuess {
    return {
        guess,
        correct: false,
        steps: [
            { kind: "ride", train: "IC", minutes: before },
            { kind: "change", station: null, minutes: change },
            { kind: "ride", train: "SPR", minutes: after },
        ],
        totalMinutes: before + change + after,
    };
}

function direct(guess: string, minutes: number): ListedGuess {
    return {
        guess,
        correct: false,
        steps: [{ kind: "ride", train: "IC", minutes }],
        totalMinutes: minutes,
    };
}

const found: ListedGuess = {
    guess: "ut",
    correct: true,
    steps: [],
    totalMinutes: 0,
};

describe("railwayTrips", () => {
    it("runs a trip to the crate, its parts end to end", () => {
        const [laid] = railwayTrips([trip("mt", 60, 15, 30)], 150);
        if (laid == null) {
            throw new Error("no trip");
        }
        const [first, second] = laid.rides;
        const [change] = laid.changes;

        expect(first?.from).toBe(laid.start);
        expect(change?.from).toBe(first?.to);
        expect(second?.from).toBe(change?.to);
        expect(second?.to).toBe(-portalGap);
        expect(laid.start).toBeCloseTo(-portalGap - (105 / 150) * boardLength);
        expect([first?.line, second?.line]).toEqual([1, 2]);
        expect(change?.known).toBe(false);
    });

    it("starts a shorter trip closer to the crate", () => {
        const [far, near] = railwayTrips([direct("mt", 120), direct("ut", 40)], 150);

        expect(near?.start).toBeGreaterThan(far?.start ?? 0);
    });

    it("keeps a ride and a change of a minute long enough to see", () => {
        const [laid] = railwayTrips([trip("asd", 1, 1, 1)], 150);

        for (const part of [...(laid?.rides ?? []), ...(laid?.changes ?? [])]) {
            expect(part.to - part.from).toBeGreaterThan(1);
        }
    });

    it("gives every guess its own track and the correct one no trip", () => {
        const trips = railwayTrips([direct("mt", 90), direct("gn", 60), found], 150);

        expect(trips.map((laid) => [laid.key, laid.track])).toEqual([
            ["mt", 0],
            ["gn", 1],
        ]);
    });

    it("sets the tracks out evenly around the middle", () => {
        expect(trackZ(0)).toBeCloseTo(-trackZ(trackCount - 1));
    });
});

describe("railwayState", () => {
    it("keeps the crate on, and stands a gantry at each half hour", () => {
        const state = railwayState("nl", 3, [direct("mt", 90)], "playing");

        expect(state.open).toBe(false);
        expect(state.gantries).toHaveLength(4);
        expect(state.gantries[0]).toBeCloseTo(portalGap + boardLength / 5);
    });

    it("starts a trip of half an hour right at the first gantry", () => {
        const state = railwayState("nl", 3, [direct("ut", 30)], "playing");

        expect(state.trips[0]?.start).toBeCloseTo(-(state.gantries[0] ?? 0));
    });

    it("tells every network's every puzzle apart", () => {
        const puzzles = [
            railwayState("nl", 3, [], "playing"),
            railwayState("nl", 4, [], "playing"),
            railwayState("ret", 3, [], "playing"),
        ].map((state) => state.puzzle);

        expect(new Set(puzzles).size).toBe(3);
    });

    it("lifts the crate once the game is over, and celebrates only a win", () => {
        expect(railwayState("nl", 3, [found], "won")).toMatchObject({
            open: true,
            won: true,
        });
        expect(railwayState("nl", 3, [direct("mt", 90)], "lost")).toMatchObject({
            open: true,
            won: false,
        });
    });
});

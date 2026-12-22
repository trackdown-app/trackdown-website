import type { ListedGuess } from "@/lib/game/trip-line";

/**
 * The example How to play explains: a guess of Maastricht, 2h 25m from the
 * mystery station, an IC for 2h 02m, a change at an unknown station and a
 * last ride of 17 minutes.
 */
export const exampleGuesses: readonly ListedGuess[] = [
    {
        guess: "mt",
        correct: false,
        steps: [
            { kind: "ride", train: "IC", minutes: 122 },
            { kind: "change", station: null, minutes: 6 },
            { kind: "ride", train: "SPR", minutes: 17 },
        ],
        totalMinutes: 145,
    },
];

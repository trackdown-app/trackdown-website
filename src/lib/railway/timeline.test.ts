import { describe, expect, it, vi } from "vitest";
import { createTimeline, easeBack, easeDrop } from "@/lib/railway/timeline";

function linear(progress: number): number {
    return progress;
}

describe("createTimeline", () => {
    it("moves a part from start to end after its delay, then rests", () => {
        const timeline = createTimeline();
        const update = vi.fn<(progress: number) => void>();
        timeline.add({ delay: 100, duration: 200, ease: linear, update });
        expect(update).toHaveBeenLastCalledWith(0);

        expect(timeline.advance(1000)).toBe(true);
        expect(timeline.advance(1050)).toBe(true);
        expect(update).toHaveBeenLastCalledWith(0);
        timeline.advance(1200);
        expect(update).toHaveBeenLastCalledWith(0.5);
        expect(timeline.advance(1400)).toBe(false);
        expect(update).toHaveBeenLastCalledWith(1);
    });

    it("goes straight to the end for less motion, for what is moving too", () => {
        const timeline = createTimeline();
        const moving = vi.fn<(progress: number) => void>();
        timeline.add({ duration: 200, ease: linear, update: moving });
        timeline.setStill(true);
        expect(moving).toHaveBeenLastCalledWith(1);

        const later = vi.fn<(progress: number) => void>();
        timeline.add({ duration: 200, ease: linear, update: later });
        expect(later.mock.calls).toEqual([[1]]);
        expect(timeline.advance(0)).toBe(false);
    });

    it("ends what is moving for another puzzle, and moves what comes after", () => {
        const timeline = createTimeline();
        const lifting = vi.fn<(progress: number) => void>();
        timeline.add({ duration: 200, ease: linear, update: lifting });
        timeline.advance(0);
        timeline.finishAll();
        expect(lifting).toHaveBeenLastCalledWith(1);
        const calls = lifting.mock.calls.length;

        const next = vi.fn<(progress: number) => void>();
        timeline.add({ duration: 200, ease: linear, update: next });
        timeline.advance(100);
        timeline.advance(200);
        expect(next).toHaveBeenLastCalledWith(0.5);
        expect(lifting).toHaveBeenCalledTimes(calls);
    });

    it("ends every easing exactly at its end", () => {
        expect(easeBack(1)).toBe(1);
        expect(easeDrop(1)).toBe(1);
    });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RailwayMessage } from "@/lib/railway/railway-messages";
import { railwayState } from "@/lib/railway/railway-state";
import { startRailway } from "@/lib/railway/start-railway";

/** What the page has told the worker since the last look. */
let sent: RailwayMessage[] = [];
/** The media queries asked for, by their text. */
let queries = new Map<string, EventTarget>();
let railway: ReturnType<typeof startRailway> | null = null;

class FakeWorker extends EventTarget {
    postMessage(message: RailwayMessage) {
        sent.push(message);
    }
    terminate() {}
}

class FakeResizeObserver {
    observe() {}
    disconnect() {}
}

function taken(): RailwayMessage[] {
    return sent.splice(0);
}

beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    queries = new Map();
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    vi.stubGlobal("devicePixelRatio", 1);
    Object.defineProperty(
        HTMLCanvasElement.prototype,
        "transferControlToOffscreen",
        {
            configurable: true,
            value: () => ({}),
        },
    );
    vi.spyOn(window, "matchMedia").mockImplementation((media) => {
        const events = queries.get(media) ?? new EventTarget();
        queries.set(media, events);
        return {
            matches: false,
            media,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: events.addEventListener.bind(events),
            removeEventListener: events.removeEventListener.bind(events),
            dispatchEvent: events.dispatchEvent.bind(events),
        };
    });

    railway = startRailway(
        document.createElement("div"),
        railwayState("nl", 3, [], "playing"),
        { onReady: vi.fn(), onFailed: vi.fn() },
    );
    vi.runAllTimers();
    expect(taken().map((message) => message.type)).toEqual(["start"]);
});

afterEach(() => {
    railway?.stop();
    Reflect.deleteProperty(
        HTMLCanvasElement.prototype,
        "transferControlToOffscreen",
    );
    vi.useRealTimers();
});

describe("startRailway", () => {
    it("turns the table back when the mouse leaves the window", () => {
        const root = document.documentElement;
        root.dispatchEvent(
            new PointerEvent("pointerleave", { pointerType: "touch" }),
        );
        expect(taken()).toEqual([]);

        root.dispatchEvent(
            new PointerEvent("pointerleave", { pointerType: "mouse" }),
        );
        expect(taken()).toEqual([{ type: "pointer", x: 0, y: 0 }]);
    });

    it("measures again on every change of the screen's pixel density", () => {
        function moveTo(density: number) {
            const before = queries.get(
                `(resolution: ${window.devicePixelRatio}dppx)`,
            );
            vi.stubGlobal("devicePixelRatio", density);
            before?.dispatchEvent(new Event("change"));
        }
        moveTo(2);
        expect(taken()).toMatchObject([{ type: "size", size: { pixelRatio: 2 } }]);
        moveTo(1.5);
        expect(taken()).toMatchObject([{ type: "size", size: { pixelRatio: 1.5 } }]);

        railway?.stop();
        moveTo(1);
        document.documentElement.dispatchEvent(
            new PointerEvent("pointerleave", { pointerType: "mouse" }),
        );
        expect(taken()).toEqual([]);
    });
});

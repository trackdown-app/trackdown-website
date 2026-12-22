import { isDarkTheme, subscribeTheme } from "@/lib/theme";
import type {
    RailwayMessage,
    RailwayReply,
    RailwaySize,
    RailwayState,
} from "@/lib/railway/railway-messages";

const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

/** More pixels than this cost battery and show no difference. */
const sharpest = 2;

/** Runs `task` once the page has loaded and is idle; the answer calls it off. */
function whenIdle(task: () => void): () => void {
    let cancelled = false;
    function run() {
        if (!cancelled) {
            task();
        }
    }
    function wait() {
        // Safari has no `requestIdleCallback`.
        if (typeof requestIdleCallback === "function") {
            requestIdleCallback(run, { timeout: 2000 });
        } else {
            setTimeout(run, 200);
        }
    }
    if (document.readyState === "complete") {
        wait();
    } else {
        addEventListener("load", wait, { once: true });
    }
    return () => {
        cancelled = true;
        removeEventListener("load", wait);
    };
}

/**
 * Calls `onChange` when the page's pixels get another density, as on a move to
 * another screen; the answer stops it. A query matches one density only, so
 * each change asks for the next.
 */
function watchPixelRatio(onChange: () => void): () => void {
    let query: MediaQueryList | null = null;
    function changed() {
        watch();
        onChange();
    }
    function watch() {
        query?.removeEventListener("change", changed);
        query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
        query.addEventListener("change", changed);
    }
    watch();
    return () => {
        query?.removeEventListener("change", changed);
    };
}

/**
 * Puts the model railway in `host` (docs/railway.md#the-worker): once the
 * page is idle, a canvas handed over to the worker that draws it, kept up to
 * date with the host's size, the theme, the motion preference and the
 * pointer. `onFailed` when this browser cannot draw it.
 */
export function startRailway(
    host: HTMLElement,
    initial: RailwayState,
    { onReady, onFailed }: { onReady: () => void; onFailed: () => void },
): { setState: (state: RailwayState) => void; stop: () => void } {
    let state = initial;
    let worker: Worker | null = null;
    const cleanups: (() => void)[] = [];

    function send(message: RailwayMessage, transfer: Transferable[] = []) {
        worker?.postMessage(message, transfer);
    }

    function measure(): RailwaySize {
        return {
            width: Math.max(1, host.clientWidth),
            height: Math.max(1, host.clientHeight),
            pixelRatio: Math.min(sharpest, window.devicePixelRatio),
        };
    }

    function stop() {
        for (const cleanup of cleanups.splice(0)) {
            cleanup();
        }
        worker?.terminate();
        worker = null;
    }

    function fail() {
        stop();
        onFailed();
    }

    function start() {
        const canvas = document.createElement("canvas");
        if (
            typeof Worker === "undefined" ||
            typeof canvas.transferControlToOffscreen !== "function"
        ) {
            fail();
            return;
        }
        canvas.className = "absolute inset-0 size-full";
        host.append(canvas);
        cleanups.push(() => {
            canvas.remove();
        });

        worker = new Worker(new URL("./railway.worker.ts", import.meta.url), {
            type: "module",
        });
        worker.addEventListener("message", (event: MessageEvent<RailwayReply>) => {
            if (event.data.type === "ready") {
                onReady();
            } else {
                fail();
            }
        });
        // The script did not load, or it broke.
        worker.addEventListener("error", fail);

        const motion = window.matchMedia(reducedMotionQuery);
        const offscreen = canvas.transferControlToOffscreen();
        send(
            {
                type: "start",
                canvas: offscreen,
                size: measure(),
                dark: isDarkTheme(),
                reducedMotion: motion.matches,
                state,
            },
            [offscreen],
        );

        function sendSize() {
            send({ type: "size", size: measure() });
        }
        const resize = new ResizeObserver(sendSize);
        resize.observe(host);
        // A move to another screen need not change the size in CSS pixels.
        const unwatchPixelRatio = watchPixelRatio(sendSize);

        function onMotion() {
            send({ type: "motion", reduced: motion.matches });
        }
        motion.addEventListener("change", onMotion);

        const unsubscribeTheme = subscribeTheme(() => {
            send({ type: "theme", dark: isDarkTheme() });
        });

        // The table turns a little with a mouse, so it reads as a model. Not
        // with a finger, which scrolls.
        function onPointer(event: PointerEvent) {
            if (event.pointerType !== "mouse" || motion.matches) {
                return;
            }
            const box = host.getBoundingClientRect();
            const inside = event.clientY < box.bottom;
            send({
                type: "pointer",
                x: inside ? (event.clientX / window.innerWidth) * 2 - 1 : 0,
                y: inside ? ((event.clientY - box.top) / box.height) * 2 - 1 : 0,
            });
        }
        /** The mouse left the window, so the table turns back. */
        function onPointerGone(event: PointerEvent) {
            if (event.pointerType === "mouse") {
                send({ type: "pointer", x: 0, y: 0 });
            }
        }
        window.addEventListener("pointermove", onPointer, { passive: true });
        const root = document.documentElement;
        root.addEventListener("pointerleave", onPointerGone);

        cleanups.push(
            () => {
                resize.disconnect();
            },
            () => {
                motion.removeEventListener("change", onMotion);
            },
            unwatchPixelRatio,
            unsubscribeTheme,
            () => {
                window.removeEventListener("pointermove", onPointer);
                root.removeEventListener("pointerleave", onPointerGone);
            },
        );
    }

    cleanups.push(whenIdle(start));

    return {
        setState(next) {
            state = next;
            send({ type: "state", state: next });
        },
        stop,
    };
}

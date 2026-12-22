import type { RailwayMessage, RailwayReply } from "@/lib/railway/railway-messages";
import type { createRailwayScene } from "@/lib/railway/railway-scene";

// The model railway's own thread (docs/railway.md#the-worker): three.js is
// only ever loaded here, so building and drawing the scene never holds up
// typing a guess.

type RailwayScene = ReturnType<typeof createRailwayScene>;
type StartMessage = Extract<RailwayMessage, { type: "start" }>;

/** The scene once it is built, or `null` when this browser cannot draw it. */
let scene: Promise<RailwayScene | null> = Promise.resolve(null);

function reply(message: RailwayReply) {
    postMessage(message);
}

async function start(message: StartMessage): Promise<RailwayScene | null> {
    try {
        // Asked for before three.js is, so a browser that cannot draw the
        // railway does not download it, and has its still picture sooner.
        const context = message.canvas.getContext("webgl2", {
            alpha: true,
            antialias: true,
            depth: true,
            // Drawn by the processor instead, it would be slow and hot.
            failIfMajorPerformanceCaveat: true,
        });
        if (context == null) {
            reply({ type: "failed" });
            return null;
        }
        const { createRailwayScene } = await import("@/lib/railway/railway-scene");
        const built = createRailwayScene(message.canvas, context, message);
        built.setState(message.state);
        reply({ type: "ready" });
        return built;
    } catch {
        reply({ type: "failed" });
        return null;
    }
}

function apply(
    built: RailwayScene,
    message: Exclude<RailwayMessage, { type: "start" }>,
) {
    switch (message.type) {
        case "size":
            built.setSize(message.size);
            break;
        case "theme":
            built.setDark(message.dark);
            break;
        case "motion":
            built.setReducedMotion(message.reduced);
            break;
        case "state":
            built.setState(message.state);
            break;
        case "pointer":
            built.setPointer(message.x, message.y);
            break;
    }
}

addEventListener("message", (event: MessageEvent<RailwayMessage>) => {
    const message = event.data;
    if (message.type === "start") {
        scene = start(message);
        return;
    }
    // What arrives while the scene is loading waits its turn.
    void scene.then((built) => {
        if (built != null) {
            apply(built, message);
        }
    });
});

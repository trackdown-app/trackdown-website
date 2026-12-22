import {
    BoxGeometry,
    Color,
    DirectionalLight,
    Group,
    HemisphereLight,
    InstancedMesh,
    Mesh,
    MeshLambertMaterial,
    Object3D,
    OrthographicCamera,
    PCFShadowMap,
    PlaneGeometry,
    Scene,
    Vector3,
    WebGLRenderer,
} from "three";
import { trackZ, viewAzimuth } from "@/lib/railway/railway-layout";
import type { RailwayTrip } from "@/lib/railway/railway-layout";
import { createRailwayMaterials } from "@/lib/railway/railway-materials";
import type { RailwaySize, RailwayState } from "@/lib/railway/railway-messages";
import {
    crateSize,
    createBed,
    createCrate,
    createGantry,
    createLandscape,
    createPlatform,
    createStartDot,
    createStation,
    createTracks,
    createTrain,
} from "@/lib/railway/railway-models";
import {
    createTimeline,
    easeBack,
    easeDrop,
    easeIn,
    easeInOut,
    easeOut,
} from "@/lib/railway/timeline";

/** How high the camera looks down from, in radians above the table. */
const pitch = 0.6;

/**
 * The part of the view that always shows, in world units from what the
 * camera looks at: the crate at the right, the longest trip at the left.
 */
const frame = { left: -18.4, right: 10.2, bottom: -13, top: 11.6 };

/**
 * From this wide the page's text lies beside the railway (`hero-layout.ts`),
 * which then takes this share of the width, at the right, and keeps clear of
 * the header it reaches up behind.
 */
const besideText = { fromPx: 1024, share: 0.68, headerPx: 84 };

/** What the camera looks at. */
const target = new Vector3(0, 0, 0);

/** Wider than this, the crate keeps its distance from the page's column. */
const widestPx = 1440;

/**
 * The most a movement goes on in one frame. A slow device, or a tab come
 * back to, plays it slower instead of missing it.
 */
const longestStepMs = 60;

/** How long a new guess's trains take in all: longer the longer the trip. */
function tripMs(trip: RailwayTrip): number {
    return 700 + 75 * Math.abs(trip.start);
}

/** Frees what a removed part holds on the graphics card. Materials are shared. */
function dispose(part: Object3D) {
    part.removeFromParent();
    part.traverse((child) => {
        if (child instanceof Mesh) {
            child.geometry.dispose();
        }
    });
}

/**
 * The model railway (docs/railway.md): draws `RailwayState` on `canvas` and
 * moves it when the state changes. Runs in the worker, and touches nothing of
 * the page. `context` is the canvas's own, which the worker has asked for.
 */
export function createRailwayScene(
    canvas: OffscreenCanvas,
    context: WebGL2RenderingContext,
    options: { size: RailwaySize; dark: boolean; reducedMotion: boolean },
) {
    const renderer = new WebGLRenderer({ canvas, context, alpha: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;

    const scene = new Scene();
    const camera = new OrthographicCamera();
    const materials = createRailwayMaterials();
    const timeline = createTimeline();
    timeline.setStill(options.reducedMotion);

    const sky = new HemisphereLight("#ffffff", "#ffe2a0", 1.9);
    const sun = new DirectionalLight("#ffffff", 2.3);
    sun.position.set(-13, 24, 15);
    sun.target.position.set(-6, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -24;
    sun.shadow.camera.right = 24;
    sun.shadow.camera.top = 18;
    sun.shadow.camera.bottom = -18;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 70;
    sun.shadow.normalBias = 0.05;
    sun.shadow.radius = 3;

    const ground = new Mesh(new PlaneGeometry(160, 90), materials.shadow);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;

    const tracks = createTracks(materials);
    const crate = createCrate(materials);
    const station = createStation(materials);
    station.group.visible = false;
    const landscape = createLandscape(materials);
    const gantries = new Group();
    const trips = new Map<string, Group>();
    scene.add(
        sky,
        sun,
        sun.target,
        ground,
        tracks,
        crate,
        station.group,
        gantries,
        ...landscape,
    );

    let size = options.size;
    let open = false;
    /** The puzzle on the table, or `null` before the first. */
    let puzzle: string | null = null;
    /** The pointer the camera leans towards, and where it leans now. */
    const pointer = { x: 0, y: 0 };
    const lean = { x: 0, y: 0 };
    let requested: number | null = null;
    /** The scene's own time, which stands still while nothing is drawn. */
    let clock = 0;
    let drawnAt: number | null = null;

    function placeCamera() {
        const turn = viewAzimuth + lean.x * 0.09;
        const rise = pitch - lean.y * 0.05;
        camera.position
            .set(
                -Math.sin(turn) * Math.cos(rise),
                Math.sin(rise),
                Math.cos(turn) * Math.cos(rise),
            )
            .multiplyScalar(60)
            .add(target);
        camera.lookAt(target);
        const beside = size.width >= besideText.fromPx;
        const share = beside ? besideText.share : 1;
        const height = size.height - (beside ? besideText.headerPx : 0);
        const scale = Math.min(
            height / (frame.top - frame.bottom),
            (Math.min(size.width, widestPx) * share) / (frame.right - frame.left),
        );
        const margin = Math.max(0, (size.width - widestPx) / 2);
        camera.right = frame.right + margin / scale;
        camera.left = camera.right - size.width / scale;
        camera.bottom = frame.bottom;
        camera.top = frame.bottom + size.height / scale;
        camera.near = 1;
        camera.far = 160;
        camera.updateProjectionMatrix();
    }

    function draw(now: number) {
        requested = null;
        clock += Math.min(longestStepMs, now - (drawnAt ?? now));
        drawnAt = now;
        const moving = timeline.advance(clock);
        lean.x += (pointer.x - lean.x) * 0.08;
        lean.y += (pointer.y - lean.y) * 0.08;
        const leaning =
            Math.abs(pointer.x - lean.x) + Math.abs(pointer.y - lean.y) > 0.002;
        placeCamera();
        renderer.render(scene, camera);
        if (moving || leaning) {
            invalidate();
        }
    }

    /** Asks for one more frame; at rest none is drawn. */
    function invalidate() {
        requested ??= requestAnimationFrame(draw);
    }

    function setSize(next: RailwaySize) {
        size = next;
        renderer.setPixelRatio(next.pixelRatio);
        renderer.setSize(next.width, next.height, false);
        invalidate();
    }

    function setDark(dark: boolean) {
        materials.setDark(dark);
        sky.color.set(dark ? "#8f86ff" : "#ffffff");
        sky.groundColor.set(dark ? "#3a2f9a" : "#ffe2a0");
        sky.intensity = dark ? 1.7 : 1.9;
        sun.color.set(dark ? "#a9a4ff" : "#ffffff");
        sun.intensity = dark ? 1.5 : 2.3;
        invalidate();
    }

    /** Lays a guess's trip. `play` runs its trains; else they stand at rest. */
    function addTrip(trip: RailwayTrip, play: boolean): Group {
        const group = new Group();
        group.position.z = trackZ(trip.track);
        scene.add(group);
        trips.set(trip.key, group);

        // In a group of its own: the dot itself is scaled flat.
        const dot = new Group();
        dot.add(createStartDot(materials));
        dot.position.x = trip.start - 0.3;
        group.add(dot);

        const perUnit = tripMs(trip) / Math.abs(trip.start);
        const depart = 260;
        if (play) {
            timeline.add({
                duration: 320,
                ease: easeBack,
                update: (progress) => {
                    dot.scale.setScalar(Math.max(0.001, progress));
                },
            });
        }

        for (const ride of trip.rides) {
            const length = ride.to - ride.from;
            const bed = createBed(ride, materials);
            bed.geometry.translate(0.5, 0, 0);
            const train = createTrain(ride, materials);
            group.add(bed, train);
            const nose = ride.to - 0.1;

            function drive(progress: number) {
                bed.scale.x = Math.max(0.001, length * progress);
                bed.position.x = ride.from;
                train.position.x = ride.from + (nose - ride.from) * progress;
            }
            if (!play) {
                drive(1);
                continue;
            }
            const delay = depart + (ride.from - trip.start) * perUnit;
            const duration = length * perUnit;
            timeline.add({ delay, duration, ease: easeInOut, update: drive });
            timeline.add({
                delay,
                duration: Math.min(260, duration),
                ease: easeOut,
                update: (progress) => {
                    train.scale.setScalar(Math.max(0.001, progress));
                },
            });
        }

        for (const change of trip.changes) {
            const platform = createPlatform(
                change.to - change.from,
                change.known,
                materials,
            );
            platform.position.x = (change.from + change.to) / 2;
            group.add(platform);
            if (play) {
                timeline.add({
                    delay: depart + (change.from - trip.start) * perUnit,
                    duration: 380,
                    ease: easeBack,
                    update: (progress) => {
                        platform.scale.setScalar(Math.max(0.001, progress));
                    },
                });
            }
        }
        return group;
    }

    /** Bits of paper in the three line colours, thrown up once and gone. */
    function celebrate() {
        const count = 150;
        const paper = new InstancedMesh(
            new BoxGeometry(0.34, 0.03, 0.22),
            new MeshLambertMaterial(),
            count,
        );
        const colours = [materials.line1, materials.line2, materials.line3];
        const pieces = Array.from({ length: count }, (_, index) => {
            const material = colours[index % colours.length] ?? materials.white;
            paper.setColorAt(index, new Color(material.color));
            return {
                x: (Math.random() - 0.65) * 15,
                z: (Math.random() - 0.4) * 19,
                peak: 9 + Math.random() * 6,
                spin: 5 + Math.random() * 12,
            };
        });
        paper.frustumCulled = false;
        scene.add(paper);
        const piece = new Object3D();
        timeline.add({
            delay: 420,
            duration: 2600,
            ease: (progress) => progress,
            update: (progress) => {
                paper.visible = progress > 0 && progress < 1;
                const out = easeOut(Math.min(1, progress * 1.6));
                for (const [index, { x, z, peak, spin }] of pieces.entries()) {
                    piece.position.set(
                        crateSize.depth / 2 + x * out,
                        3 + peak * 4 * progress * (1 - progress) - 3 * progress,
                        z * out,
                    );
                    piece.rotation.set(progress * spin, spin, progress * spin * 0.7);
                    piece.scale.setScalar(Math.min(1, (1 - progress) * 6));
                    piece.updateMatrix();
                    paper.setMatrixAt(index, piece.matrix);
                }
                paper.instanceMatrix.needsUpdate = true;
                if (progress === 1) {
                    dispose(paper);
                }
            },
        });
    }

    /** Lifts the crate off the station. */
    function openCrate(play: boolean, won: boolean) {
        open = true;
        station.group.visible = true;
        if (!play) {
            crate.visible = false;
            return;
        }
        // The last guess's list row and the crate share the moment.
        timeline.add({
            delay: 250,
            duration: 1150,
            ease: (progress) => progress,
            update: (progress) => {
                // A tug first, then up and away.
                const tug = Math.sin(Math.min(1, progress / 0.3) * Math.PI) * 0.35;
                const away = easeIn(Math.max(0, (progress - 0.25) / 0.75));
                crate.position.y = tug + away * 30;
                crate.rotation.x = -away * 0.5;
                crate.visible = progress < 1;
            },
        });
        timeline.add({
            delay: 950,
            duration: 700,
            ease: easeBack,
            update: (progress) => {
                station.tower.scale.y = 0.62 + 0.38 * progress;
            },
        });
        if (won) {
            celebrate();
        }
    }

    /** The one movement of its own: the railway is set out as the page opens. */
    function setOut() {
        timeline.add({
            duration: 800,
            ease: easeOut,
            update: (progress) => {
                tracks.scale.x = Math.max(0.001, progress);
            },
        });
        timeline.add({
            delay: 250,
            duration: 750,
            ease: easeDrop,
            update: (progress) => {
                crate.position.y = (1 - progress) * 24;
            },
        });
        for (const [index, part] of landscape.entries()) {
            timeline.add({
                delay: 350 + index * 45,
                duration: 420,
                ease: easeBack,
                update: (progress) => {
                    part.scale.setScalar(Math.max(0.001, progress));
                },
            });
        }
    }

    function setState(state: RailwayState) {
        const first = puzzle == null;
        // Another puzzle's guesses are kept ones, so they are simply there.
        const atRest = puzzle !== state.puzzle;
        puzzle = state.puzzle;
        if (atRest) {
            // Nothing of the last puzzle moves on into this one: a crate still
            // lifting would end up hidden.
            timeline.finishAll();
        }
        const kept = new Set(state.trips.map((trip) => trip.key));
        for (const [key, group] of trips) {
            if (!kept.has(key)) {
                dispose(group);
                trips.delete(key);
            }
        }
        for (const trip of state.trips) {
            const earlier = trips.get(trip.key);
            const plan = JSON.stringify(trip);
            if (earlier?.userData["plan"] === plan) {
                continue;
            }
            if (earlier != null) {
                // Laid again: a longer trip changes the scale of them all, and
                // a guess can name a change on an earlier one.
                dispose(earlier);
            }
            addTrip(trip, !atRest && earlier == null).userData["plan"] = plan;
        }
        for (const gantry of [...gantries.children]) {
            dispose(gantry);
        }
        for (const distance of state.gantries) {
            const gantry = createGantry(materials);
            gantry.position.x = -distance;
            gantries.add(gantry);
        }
        if (first) {
            setOut();
        }
        if (state.open && !open) {
            openCrate(!atRest, state.won);
        } else if (!state.open && open) {
            // Another puzzle: the crate is back on.
            open = false;
            station.group.visible = false;
            crate.visible = true;
            crate.position.y = 0;
            crate.rotation.x = 0;
        }
        invalidate();
    }

    setDark(options.dark);
    setSize(options.size);

    // The browser may take the context away, from a tab in the background for
    // one. three.js sets itself up again when it is back, in a listener added
    // before this one, but draws nothing.
    canvas.addEventListener("webglcontextrestored", invalidate);

    return {
        setSize,
        setDark,
        setState,
        setReducedMotion(reduced: boolean) {
            timeline.setStill(reduced);
            if (reduced) {
                pointer.x = 0;
                pointer.y = 0;
            }
            invalidate();
        },
        setPointer(x: number, y: number) {
            pointer.x = x;
            pointer.y = y;
            invalidate();
        },
    };
}

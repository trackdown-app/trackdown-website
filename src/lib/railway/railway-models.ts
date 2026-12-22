import {
    BoxGeometry,
    ConeGeometry,
    CylinderGeometry,
    ExtrudeGeometry,
    Group,
    InstancedMesh,
    Matrix4,
    Mesh,
    Path,
    PlaneGeometry,
    Shape,
    SphereGeometry,
    TorusGeometry,
} from "three";
import type { BufferGeometry, Material } from "three";
import {
    boardLength,
    trackCount,
    trackSpacing,
    trackZ,
    viewAzimuth,
} from "@/lib/railway/railway-layout";
import type { RailwayRide } from "@/lib/railway/railway-layout";
import { lineMaterial } from "@/lib/railway/railway-materials";
import type { RailwayMaterials } from "@/lib/railway/railway-materials";

// The model railway's parts (docs/railway.md#the-models), all built from
// three.js shapes in code: there is no model file to download. Units and
// axes as in `railway-layout.ts`; y is up and the table is at y = 0.

/** The crate's outer size: along the tracks, across them, and up. */
export const crateSize = {
    depth: 7.4,
    width: trackCount * trackSpacing + 1.2,
    height: 6.6,
};

/** How far the empty rails run on, past the edge of any screen. */
const railLength = 70;

function solid(geometry: BufferGeometry, material: Material): Mesh {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}

/** A box by its size, its centre at `x`, `z` and its foot at `y`. */
function box(
    material: Material,
    [length, height, width]: [length: number, height: number, width: number],
    [x, y, z]: [x: number, y: number, z: number],
): Mesh {
    const mesh = solid(new BoxGeometry(length, height, width), material);
    mesh.position.set(x, y + height / 2, z);
    return mesh;
}

/**
 * The question mark: three quarters of a ring, a stem and a dot, about
 * `size` high and centred, facing +z.
 */
export function questionMark(
    material: Material,
    size: number,
    depth: number,
): Group {
    const group = new Group();
    const radius = size * 0.24;
    const stroke = size * 0.17;
    const hook = new Shape();
    hook.absarc(0, 0, radius + stroke / 2, Math.PI * 0.96, -Math.PI / 2, true);
    hook.absarc(0, 0, radius - stroke / 2, -Math.PI / 2, Math.PI * 0.96, false);
    const extrude = { depth, bevelEnabled: false, curveSegments: 28 };
    const arc = solid(new ExtrudeGeometry(hook, extrude), material);
    arc.position.y = size * 0.17;
    const stem = solid(new BoxGeometry(stroke, size * 0.26, depth), material);
    stem.position.set(0, size * 0.17 - radius - size * 0.045, depth / 2);
    const dot = solid(
        new CylinderGeometry(stroke * 0.62, stroke * 0.62, depth, 24),
        material,
    );
    dot.rotation.x = Math.PI / 2;
    dot.position.set(0, -size * 0.4, depth / 2);
    group.add(arc, stem, dot);
    return group;
}

/** An arched opening's outline, its foot at y = 0. */
function archShape(width: number, height: number): Shape {
    const shape = new Shape();
    const radius = width / 2;
    shape.moveTo(-radius, 0);
    shape.lineTo(-radius, height - radius);
    shape.absarc(0, height - radius, radius, Math.PI, 0, true);
    shape.lineTo(radius, 0);
    shape.closePath();
    return shape;
}

/** The six tracks: sleepers and rails, from inside the crate to off the table. */
export function createTracks(materials: RailwayMaterials): Group {
    const group = new Group();
    const start = crateSize.depth - 1.6;
    const pitch = 0.62;
    const perTrack = Math.ceil((railLength + start) / pitch);
    const sleepers = new InstancedMesh(
        new BoxGeometry(0.24, 0.08, 1.2),
        materials.sleeper,
        perTrack * trackCount,
    );
    sleepers.receiveShadow = true;
    const place = new Matrix4();
    for (let track = 0; track < trackCount; track += 1) {
        const z = trackZ(track);
        for (let index = 0; index < perTrack; index += 1) {
            place.makeTranslation(start - index * pitch, 0.04, z);
            sleepers.setMatrixAt(track * perTrack + index, place);
        }
        for (const side of [-1, 1]) {
            const rail = box(
                materials.rail,
                [railLength + start, 0.1, 0.09],
                [(start - railLength) / 2, 0.12, z + side * 0.36],
            );
            group.add(rail);
        }
    }
    group.add(sleepers);
    return group;
}

/**
 * The crate over the mystery station: battens along its edges, an arched
 * opening for each track in front, and a question mark on its side and top.
 */
export function createCrate(materials: RailwayMaterials): Group {
    const group = new Group();
    const { depth, width, height } = crateSize;
    const wall = 0.25;

    // The front, with an arched opening for each track.
    const front = new Shape();
    front.moveTo(-width / 2, 0);
    front.lineTo(width / 2, 0);
    front.lineTo(width / 2, height);
    front.lineTo(-width / 2, height);
    front.closePath();
    for (let track = 0; track < trackCount; track += 1) {
        const hole = new Path();
        hole.setFromPoints(
            archShape(1.46, 1.95)
                .getPoints(12)
                .map((point) => point.clone().setX(point.x + trackZ(track))),
        );
        front.holes.push(hole);
        const rim = new Shape(archShape(1.7, 2.07).getPoints(12));
        rim.holes.push(new Path(archShape(1.46, 1.95).getPoints(12)));
        const frame = solid(
            new ExtrudeGeometry(rim, { depth: 0.16, bevelEnabled: false }),
            materials.crateMark,
        );
        frame.rotation.y = -Math.PI / 2;
        frame.position.set(0, 0, trackZ(track));
        group.add(frame);
    }
    const frontWall = solid(
        new ExtrudeGeometry(front, { depth: wall, bevelEnabled: false }),
        materials.crate,
    );
    // From the x, y plane onto the z, y plane, its face towards -x.
    frontWall.rotation.y = -Math.PI / 2;
    frontWall.position.x = wall;
    group.add(frontWall);

    group.add(
        // Darkness behind the openings.
        box(materials.portal, [0.1, height - 0.4, width - 0.4], [wall, 0, 0]),
        box(materials.crate, [depth, height, wall], [depth / 2, 0, width / 2]),
        box(materials.crate, [depth, height, wall], [depth / 2, 0, -width / 2]),
        box(materials.crate, [wall, height, width], [depth, 0, 0]),
        box(materials.crate, [depth, wall, width], [depth / 2, height - wall, 0]),
    );

    // Battens along the edges, a little proud of the walls.
    const batten = 0.5;
    const proud = 0.12;
    for (const z of [-width / 2, width / 2]) {
        group.add(
            box(
                materials.crateTrim,
                [depth + proud * 2, batten, batten],
                [depth / 2, height - batten + proud, z],
            ),
        );
        for (const x of [0.1, depth - 0.1]) {
            group.add(box(materials.crateTrim, [batten, height, batten], [x, 0, z]));
        }
    }
    for (const x of [0.1, depth - 0.1]) {
        group.add(
            box(
                materials.crateTrim,
                [batten, batten, width],
                [x, height - batten + proud, 0],
            ),
        );
    }
    group.add(
        box(
            materials.crateTrim,
            [depth, batten * 0.8, batten],
            [depth / 2, 0, width / 2],
        ),
    );

    const side = questionMark(materials.crateMark, 5, 0.3);
    side.position.set(depth / 2, height / 2 + 0.05, width / 2 + 0.1);
    group.add(side);
    return group;
}

/**
 * The station under the crate: a glass train shed over the six tracks and,
 * behind it, the station building with its clock tower. No real station, so
 * it gives nothing away on any network.
 */
export function createStation(materials: RailwayMaterials): {
    group: Group;
    tower: Group;
} {
    const group = new Group();
    const radius = crateSize.width / 2 - 0.55;
    // The shed is lower than a half circle, as the big ones are.
    const flatten = 0.82;
    const shedLength = 4.4;

    const glass = new Mesh(
        new CylinderGeometry(radius, radius, shedLength, 40, 1, true, 0, Math.PI),
        materials.glass,
    );
    // The half cylinder's axis along the tracks, its curve up.
    glass.rotation.set(0, 0, Math.PI / 2);
    glass.scale.x = flatten;
    glass.position.x = 0.3 + shedLength / 2;
    group.add(glass);
    for (let rib = 0; rib < 5; rib += 1) {
        const arch = solid(
            new TorusGeometry(radius, rib === 0 ? 0.2 : 0.11, 8, 40, Math.PI),
            materials.white,
        );
        arch.rotation.y = Math.PI / 2;
        arch.scale.y = flatten;
        arch.position.x = 0.3 + (rib * shedLength) / 4;
        group.add(arch);
    }
    // The purlins, along the shed.
    for (const angle of [0.2, 0.35, 0.5, 0.65, 0.8]) {
        const purlin = solid(new BoxGeometry(shedLength, 0.1, 0.1), materials.white);
        purlin.position.set(
            0.3 + shedLength / 2,
            Math.sin(angle * Math.PI) * radius * flatten,
            Math.cos(angle * Math.PI) * radius,
        );
        group.add(purlin);
    }

    // The building across the tracks' end.
    const back = 0.3 + shedLength + 1;
    const width = crateSize.width - 0.8;
    group.add(
        box(materials.white, [1.9, 3.5, width], [back, 0, 0]),
        box(materials.ink, [2.1, 0.22, width + 0.2], [back, 3.5, 0]),
    );
    for (let bay = -3; bay <= 3; bay += 1) {
        const opening = solid(
            new ExtrudeGeometry(archShape(0.85, 1.5), {
                depth: 0.05,
                bevelEnabled: false,
            }),
            materials.window,
        );
        opening.rotation.y = -Math.PI / 2;
        opening.position.set(back - 0.95, 0.9, bay * 1.62);
        group.add(opening);
    }
    for (const y of [0.5, 2]) {
        group.add(box(materials.window, [1.1, 0.95, 0.06], [back, y, width / 2]));
    }

    // The clock tower, which rises once the crate is off.
    const tower = new Group();
    const towerX = back;
    const towerZ = width / 2 - 1.3;
    tower.add(
        box(materials.white, [1.7, 6.6, 1.7], [towerX, 0, towerZ]),
        box(materials.ink, [1.95, 0.2, 1.95], [towerX, 6.6, towerZ]),
    );
    const spire = solid(new ConeGeometry(1.25, 1.9, 4), materials.roof);
    spire.rotation.y = Math.PI / 4;
    spire.position.set(towerX, 7.75, towerZ);
    tower.add(spire);
    for (const face of ["side", "front"] as const) {
        const clock = new Group();
        const rim = solid(new CylinderGeometry(0.66, 0.66, 0.1, 28), materials.ink);
        const dial = solid(
            new CylinderGeometry(0.54, 0.54, 0.14, 28),
            materials.dial,
        );
        const hour = solid(new BoxGeometry(0.1, 0.2, 0.34), materials.ink);
        hour.position.z = -0.14;
        const minute = solid(new BoxGeometry(0.34, 0.2, 0.09), materials.ink);
        minute.position.x = 0.15;
        clock.add(rim, dial, hour, minute);
        if (face === "side") {
            clock.rotation.x = Math.PI / 2;
            clock.position.set(towerX, 5.5, towerZ + 0.88);
        } else {
            clock.rotation.set(Math.PI / 2, 0, Math.PI / 2);
            clock.position.set(towerX - 0.88, 5.5, towerZ);
        }
        tower.add(clock);
    }
    group.add(tower);
    return { group, tower };
}

/** How long a train is on a ride, and how many cars it has. */
function trainCars(ride: RailwayRide): { count: number; length: number } {
    const longest = Math.min(6.6, (ride.to - ride.from) * 0.82);
    const count = Math.max(1, Math.min(3, Math.floor(longest / 1.7)));
    return { count, length: Math.min(2.2, longest / count) };
}

/**
 * A train in a ride's line colour, its nose at x = 0 and its cars behind it:
 * as many as the ride has room for.
 */
export function createTrain(ride: RailwayRide, materials: RailwayMaterials): Group {
    const train = new Group();
    const { count, length } = trainCars(ride);
    const gap = 0.12;
    const width = 1.08;
    const foot = 0.28;
    const height = 1.22;
    const paint = lineMaterial(materials, ride.line);
    for (let car = 0; car < count; car += 1) {
        const front = -car * length;
        const back = front - length + gap;
        const nose = car === 0 ? 0.42 : 0.06;
        const profile = new Shape();
        profile.moveTo(back, 0);
        profile.lineTo(front, 0);
        profile.lineTo(front, height * 0.36);
        profile.quadraticCurveTo(front - nose * 0.3, height, front - nose, height);
        profile.lineTo(back + 0.06, height);
        profile.lineTo(back, height - 0.06);
        profile.closePath();
        const body = solid(
            new ExtrudeGeometry(profile, {
                depth: width - 0.12,
                bevelThickness: 0.06,
                bevelSize: 0.05,
                bevelSegments: 2,
                curveSegments: 8,
            }),
            paint,
        );
        body.position.set(0, foot, -(width - 0.12) / 2);
        const middle = (front - nose + back) / 2;
        const room = front - nose - back;
        train.add(
            body,
            box(
                materials.window,
                [Math.max(0.2, room - 0.24), 0.36, width + 0.04],
                [middle - 0.02, foot + 0.6, 0],
            ),
            box(
                materials.white,
                [Math.max(0.2, room - 0.1), 0.07, width - 0.24],
                [middle, foot + height + 0.03, 0],
            ),
            box(
                materials.ink,
                [length * 0.72, 0.2, width - 0.34],
                [(front + back) / 2, 0.14, 0],
            ),
        );
        if (car === 0) {
            const screen = box(
                materials.window,
                [0.06, 0.42, width - 0.34],
                [front - 0.14, foot + 0.52, 0],
            );
            screen.rotation.z = 0.3;
            train.add(screen);
        }
    }
    // The headlight's pool on the track ahead, at night.
    const beam = new Mesh(new PlaneGeometry(3.4, 2.2), materials.lamp);
    beam.rotation.x = -Math.PI / 2;
    beam.position.set(0.9, 0.2, 0);
    train.add(beam);
    return train;
}

/** The coloured bed under a ride, one unit long from x = 0, to be stretched. */
export function createBed(ride: RailwayRide, materials: RailwayMaterials): Mesh {
    const bed = box(
        lineMaterial(materials, ride.line),
        [1, 0.13, 1.34],
        [0.5, 0, 0],
    );
    bed.castShadow = false;
    return bed;
}

/** A platform where the player changes trains: the guess list's ring, in the round. */
export function createPlatform(
    length: number,
    known: boolean,
    materials: RailwayMaterials,
): Group {
    const group = new Group();
    const radius = 0.86;
    const straight = Math.max(0, length + 0.3 - radius * 2);
    function pill(inset: number): Shape {
        const r = radius - inset;
        const shape = new Shape();
        shape.absarc(straight / 2, 0, r, -Math.PI / 2, Math.PI / 2, false);
        shape.absarc(-straight / 2, 0, r, Math.PI / 2, Math.PI * 1.5, false);
        shape.closePath();
        return shape;
    }
    const flat = { bevelEnabled: false, curveSegments: 20 };
    const rim = solid(
        new ExtrudeGeometry(pill(0), { ...flat, depth: 0.34 }),
        materials.ink,
    );
    const top = solid(
        new ExtrudeGeometry(pill(0.2), { ...flat, depth: 0.4 }),
        materials.white,
    );
    rim.rotation.x = -Math.PI / 2;
    top.rotation.x = -Math.PI / 2;
    group.add(rim, top);
    if (!known) {
        const mark = questionMark(materials.ink, 1.3, 0.06);
        mark.rotation.x = -Math.PI / 2;
        // Lying flat, and upright to the viewer.
        const turned = new Group();
        turned.rotation.y = -viewAzimuth;
        turned.position.y = 0.4;
        turned.add(mark);
        group.add(turned);
    }
    return group;
}

/** The guess itself: the guess list's dot, in the round. */
export function createStartDot(materials: RailwayMaterials): Mesh {
    const dot = solid(
        new SphereGeometry(0.74, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2),
        materials.start,
    );
    dot.scale.y = 0.8;
    return dot;
}

/** A gantry over every track, marking a step of the board's time grid. */
export function createGantry(materials: RailwayMaterials): Group {
    const group = new Group();
    const half = (trackCount * trackSpacing) / 2 + 0.25;
    group.add(box(materials.gantry, [0.13, 0.2, half * 2], [0, 2.75, 0]));
    for (const side of [-1, 1]) {
        group.add(
            box(materials.gantry, [0.18, 2.95, 0.18], [0, 0, side * half]),
            box(materials.gantry, [0.5, 0.16, 0.5], [0, 0, side * half]),
        );
        const pool = new Mesh(new PlaneGeometry(5, 5), materials.lamp);
        pool.rotation.x = -Math.PI / 2;
        pool.position.set(0, 0.02, side * half);
        group.add(pool);
    }
    for (let track = 0; track < trackCount; track += 1) {
        group.add(
            box(materials.ink, [0.16, 0.42, 0.3], [-0.05, 2.36, trackZ(track)]),
        );
    }
    return group;
}

function createTree(materials: RailwayMaterials, size: number): Group {
    const tree = new Group();
    const trunk = solid(
        new CylinderGeometry(0.1 * size, 0.13 * size, 0.7 * size, 8),
        materials.trunk,
    );
    trunk.position.y = 0.35 * size;
    const crown = solid(new SphereGeometry(0.72 * size, 14, 10), materials.leaf);
    crown.scale.y = 1.25;
    crown.position.y = 1.4 * size;
    tree.add(trunk, crown);
    return tree;
}

function createHouse(materials: RailwayMaterials): Group {
    const house = new Group();
    const gable = new Shape();
    gable.moveTo(-0.85, 0);
    gable.lineTo(0.85, 0);
    gable.lineTo(0.85, 1.3);
    gable.lineTo(0, 2.2);
    gable.lineTo(-0.85, 1.3);
    gable.closePath();
    const walls = solid(
        new ExtrudeGeometry(gable, { depth: 2, bevelEnabled: false }),
        materials.white,
    );
    walls.position.z = -1;
    house.add(walls);
    for (const side of [-1, 1]) {
        const roof = solid(new BoxGeometry(1.42, 0.12, 2.24), materials.roof);
        roof.position.set(side * 0.47, 1.82, 0);
        roof.rotation.z = -side * Math.atan2(0.9, 0.85);
        house.add(roof);
    }
    house.add(
        box(materials.window, [0.42, 0.75, 0.06], [-0.3, 0, 1]),
        box(materials.window, [0.36, 0.36, 0.06], [0.38, 0.62, 1]),
        box(materials.window, [0.36, 0.36, 0.06], [0, 1.35, 1]),
    );
    return house;
}

/** Trees and houses in front of the railway and behind the crate, clear of the page's text. */
export function createLandscape(materials: RailwayMaterials): Group[] {
    // Far enough forward that no roof hides a train on the nearest track.
    const front = trackZ(0) + 3.7;
    const trees: [x: number, z: number, size: number][] = [
        [0.2, front + 0.6, 1.25],
        [-1.6, front - 0.2, 0.9],
        [-1.2, front + 2.6, 1],
        [-8.6, front + 0.3, 1.1],
        [-9.6, front + 3.4, 1.3],
        [-13.6, front + 1.4, 1],
        [-14.6, front + 0.3, 1.2],
        [-boardLength + 1.6, front + 1, 1.1],
    ];
    const houses: [x: number, z: number, turn: number][] = [
        [-4.6, front + 1, 0.1],
        [-6.2, front + 4.4, 0.32],
        [-11.4, front + 1.6, -0.14],
    ];
    return [
        ...trees.map(([x, z, size]) => {
            const tree = createTree(materials, size);
            tree.position.set(x, 0, z);
            return tree;
        }),
        ...houses.map(([x, z, turn]) => {
            const house = createHouse(materials);
            house.position.set(x, 0, z);
            house.rotation.y = turn;
            return house;
        }),
    ];
}

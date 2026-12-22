import {
    DataTexture,
    LinearFilter,
    MeshBasicMaterial,
    MeshLambertMaterial,
    ShadowMaterial,
} from "three";

/**
 * The model railway's colours by day and by night (docs/railway.md#day-and-night),
 * after the site's tokens in `src/styles.css`: the worker cannot read the
 * page's custom properties. The ground is never drawn, only the shadows on
 * it, so the page's own yellow or indigo shows through.
 */
const colours = {
    crate: { day: "#2b2380", night: "#ffc629" },
    crateTrim: { day: "#4336b8", night: "#ffdc7a" },
    crateMark: { day: "#ffffff", night: "#1b1550" },
    portal: { day: "#0d0a26", night: "#0d0a26" },
    rail: { day: "#17133f", night: "#8f86d8" },
    sleeper: { day: "#c78f0a", night: "#372d8f" },
    gantry: { day: "#17133f", night: "#6a60c4" },
    line1: { day: "#2f45d8", night: "#5f73ff" },
    line2: { day: "#c4267a", night: "#f0559f" },
    line3: { day: "#0b8a61", night: "#2fbf8b" },
    white: { day: "#ffffff", night: "#d9d4ff" },
    ink: { day: "#17133f", night: "#0f0b33" },
    /** The guess's dot: the page's ink, so white at night, as on the guess list. */
    start: { day: "#17133f", night: "#f2f0ff" },
    window: { day: "#17133f", night: "#ffe08a" },
    /** The station clock's face, lit at night. */
    dial: { day: "#ffffff", night: "#ffe08a" },
    glass: { day: "#d8f0ff", night: "#ffd566" },
    leaf: { day: "#0b7f5a", night: "#13564f" },
    trunk: { day: "#6b4310", night: "#2a1f57" },
    roof: { day: "#e8553a", night: "#7a3a78" },
} as const;

type ColourName = keyof typeof colours;

const colourNames: readonly ColourName[] = [
    "crate",
    "crateTrim",
    "crateMark",
    "portal",
    "rail",
    "sleeper",
    "gantry",
    "line1",
    "line2",
    "line3",
    "white",
    "ink",
    "start",
    "window",
    "dial",
    "glass",
    "leaf",
    "trunk",
    "roof",
];

/** A soft round spot, white in the middle, for a lamp's light on the ground. */
function spotTexture(): DataTexture {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
            const distance = Math.hypot(x - 31.5, y - 31.5) / 31.5;
            const light = Math.max(0, 1 - distance) ** 2 * 255;
            // The falloff is in the alpha: the canvas itself is see-through.
            data.set([255, 255, 255, light], (y * size + x) * 4);
        }
    }
    const texture = new DataTexture(data, size, size);
    texture.magFilter = LinearFilter;
    texture.needsUpdate = true;
    return texture;
}

function lambert(name: ColourName): MeshLambertMaterial {
    return new MeshLambertMaterial({ color: colours[name].day });
}

/** Every material of the scene, shared by its models. */
export function createRailwayMaterials() {
    const materials = {
        crate: lambert("crate"),
        crateTrim: lambert("crateTrim"),
        crateMark: lambert("crateMark"),
        portal: lambert("portal"),
        rail: lambert("rail"),
        sleeper: lambert("sleeper"),
        gantry: lambert("gantry"),
        line1: lambert("line1"),
        line2: lambert("line2"),
        line3: lambert("line3"),
        white: lambert("white"),
        ink: lambert("ink"),
        start: lambert("start"),
        window: lambert("window"),
        dial: lambert("dial"),
        glass: lambert("glass"),
        leaf: lambert("leaf"),
        trunk: lambert("trunk"),
        roof: lambert("roof"),
    } satisfies Record<ColourName, MeshLambertMaterial>;
    materials.glass.transparent = true;
    materials.glass.depthWrite = false;

    const shadow = new ShadowMaterial({ color: "#5a3200" });
    const lamp = new MeshBasicMaterial({
        map: spotTexture(),
        color: "#ffb84d",
        opacity: 0.5,
        transparent: true,
        depthWrite: false,
    });

    /** Dresses the whole railway for day or night. */
    function setDark(dark: boolean) {
        const time = dark ? "night" : "day";
        for (const name of colourNames) {
            materials[name].color.set(colours[name][time]);
        }
        materials.window.emissive.set(dark ? colours.window.night : "#000000");
        // The blue light would turn the yellow crate brown.
        materials.crate.emissive.set(dark ? "#b07d00" : "#000000");
        materials.crateTrim.emissive.set(dark ? "#b88a20" : "#000000");
        materials.dial.emissive.set(dark ? colours.dial.night : "#000000");
        materials.glass.emissive.set(dark ? "#a86a10" : "#000000");
        materials.glass.opacity = dark ? 0.6 : 0.5;
        shadow.color.set(dark ? "#050217" : "#7a4a00");
        shadow.opacity = dark ? 0.5 : 0.34;
        lamp.visible = dark;
    }
    setDark(false);

    return { ...materials, shadow, lamp, setDark };
}

export type RailwayMaterials = ReturnType<typeof createRailwayMaterials>;

/** The material of a trip's line colour, as the guess list draws it. */
export function lineMaterial(
    materials: RailwayMaterials,
    line: 1 | 2 | 3,
): MeshLambertMaterial {
    if (line === 1) {
        return materials.line1;
    }
    return line === 2 ? materials.line2 : materials.line3;
}

import type { CampaignDelivery } from "@/lib/push/campaign-schemas";

// When a campaign is sent in each time zone (docs/push.md#slots). A slot is
// one UTC moment, shared by every zone whose clock says `localTime` then.
// Pure: the sender works a zone's slot out again from the campaign alone.

const dayMs = 24 * 60 * 60 * 1000;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** `zone`'s formatter, kept because making one is slow; throws for an unknown zone. */
function formatterOf(zone: string): Intl.DateTimeFormat {
    const kept = formatters.get(zone);
    if (kept != null) {
        return kept;
    }
    const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        calendar: "gregory",
        numberingSystem: "latn",
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    });
    formatters.set(zone, formatter);
    return formatter;
}

/** How far `zone`'s clock is ahead of UTC at `instant`, in ms. */
export function offsetAt(zone: string, instant: number): number {
    const parts = new Map<string, number>();
    for (const { type, value } of formatterOf(zone).formatToParts(instant)) {
        parts.set(type, Number(value));
    }
    const clock = Date.UTC(
        parts.get("year") ?? 0,
        (parts.get("month") ?? 1) - 1,
        parts.get("day") ?? 1,
        parts.get("hour") ?? 0,
        parts.get("minute") ?? 0,
        parts.get("second") ?? 0,
    );
    return clock - Math.floor(instant / 1000) * 1000;
}

/**
 * The UTC moment (ms) at which `zone`'s clock says `localTime`
 * (`YYYY-MM-DDTHH:mm`). A time that happens twice, when the clock goes back,
 * is the first of the two. A time the clock skips, when it goes forward,
 * moves forward by the length of the gap: 02:30 becomes 03:30.
 */
export function localTimeToInstant(localTime: string, zone: string): number {
    const clock = Date.parse(`${localTime}:00.000Z`);
    const offsetBefore = offsetAt(zone, clock - dayMs);
    const withBefore = clock - offsetBefore;
    if (offsetAt(zone, withBefore) === offsetBefore) {
        return withBefore;
    }
    const offsetAfter = offsetAt(zone, clock + dayMs);
    const withAfter = clock - offsetAfter;
    if (offsetAt(zone, withAfter) === offsetAfter) {
        return withAfter;
    }
    // In the gap: the offset from before it lands as far past the gap as
    // `localTime` is into it.
    return withBefore;
}

/** The zones of `zones` this runtime knows; its data may be older than Redis's. */
export function knownZones(zones: Iterable<string>): ReadonlyArray<string> {
    return [...zones].filter((zone) => {
        try {
            formatterOf(zone);
            return true;
        } catch {
            return false;
        }
    });
}

/**
 * The slot (ms) `zone` is sent in, or `null` when its moment had passed by
 * `createdAt` and `ifPassed` is `skip`. A passed moment that is still sent
 * shares the slot of `createdAt`: right away.
 */
export function slotOfZone(
    delivery: Extract<CampaignDelivery, { mode: "local" }>,
    zone: string,
    createdAt: number,
): number | null {
    const moment = localTimeToInstant(delivery.localTime, zone);
    if (moment >= createdAt) {
        return moment;
    }
    return delivery.ifPassed === "send" ? createdAt : null;
}

/** The slot (ms) of each zone as the campaign was made; `null` is left out. */
export type ZoneSlots = Readonly<Record<string, number | null>>;

/** `slotOfZone` for every zone of `zones` the runtime knows, to keep with the campaign. */
export function zoneSlotsOf(
    delivery: Extract<CampaignDelivery, { mode: "local" }>,
    zones: Iterable<string>,
    createdAt: number,
): ZoneSlots {
    return Object.fromEntries(
        knownZones(new Set(zones)).map((zone) => [
            zone,
            slotOfZone(delivery, zone, createdAt),
        ]),
    );
}

/**
 * The slot `zone` is sent in, from the `kept` slots, so newer time zone data
 * moves no zone out of its slot. A zone that was not known then gets the
 * slot nearest to its own moment. `null` when it is left out.
 */
export function keptSlotOfZone(
    kept: ZoneSlots,
    delivery: Extract<CampaignDelivery, { mode: "local" }>,
    zone: string,
    createdAt: number,
): number | null {
    const known = kept[zone];
    if (known !== undefined) {
        return known;
    }
    if (knownZones([zone]).length === 0) {
        return null;
    }
    const moment = slotOfZone(delivery, zone, createdAt);
    if (moment == null) {
        return null;
    }
    let nearest: number | null = null;
    for (const at of Object.values(kept)) {
        if (
            at != null &&
            (nearest == null || Math.abs(at - moment) < Math.abs(nearest - moment))
        ) {
            nearest = at;
        }
    }
    return nearest;
}

/** One moment of a local time, for the admin page to show before it is sent. */
export type PreviewSlot = {
    /** When the clocks in `zones` say the local time (ms). */
    at: number;
    zones: ReadonlyArray<string>;
    /** Whether that is over at `now`: sent right away or left out, by `ifPassed`. */
    passed: boolean;
};

/** Every moment `localTime` happens at over `zones`, earliest first, passed ones too. */
export function previewSlots(
    localTime: string,
    zones: Iterable<string>,
    now: number,
): ReadonlyArray<PreviewSlot> {
    // Made before any moment, nothing has passed, so each zone keeps its own.
    return slotsOf(
        { mode: "local", localTime, ifPassed: "skip" },
        zones,
        Number.NEGATIVE_INFINITY,
    ).map((slot) => ({ ...slot, passed: slot.at < now }));
}

export type Slot = { at: number; zones: ReadonlyArray<string> };

/**
 * The slots of `delivery` over `zones`, earliest first, each zone in the one
 * slot it is sent in. An `instant` delivery is one slot, whatever the zones.
 */
export function slotsOf(
    delivery: CampaignDelivery,
    zones: Iterable<string>,
    createdAt: number,
): ReadonlyArray<Slot> {
    const known = knownZones(new Set(zones));
    if (delivery.mode === "instant") {
        return [
            {
                at: delivery.at == null ? createdAt : Date.parse(delivery.at),
                zones: known,
            },
        ];
    }
    const slots = new Map<number, Array<string>>();
    for (const zone of known) {
        const at = slotOfZone(delivery, zone, createdAt);
        if (at != null) {
            slots.set(at, [...(slots.get(at) ?? []), zone]);
        }
    }
    return [...slots]
        .map(([at, slotZones]) => ({ at, zones: slotZones }))
        .sort((a, b) => a.at - b.at);
}

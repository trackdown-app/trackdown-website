import { describe, expect, it } from "vitest";
import {
    keptSlotOfZone,
    localTimeToInstant,
    previewSlots,
    slotOfZone,
    slotsOf,
    zoneSlotsOf,
} from "@/lib/push/campaign-slots";

function instant(localTime: string, zone: string): string {
    return new Date(localTimeToInstant(localTime, zone)).toISOString();
}

describe("previewSlots", () => {
    it("keeps each zone at its own moment and marks the ones that passed", () => {
        expect(
            previewSlots(
                "2026-12-24T09:00",
                ["Europe/Amsterdam", "Europe/Paris", "Asia/Tokyo", "Asia/Kolkata"],
                Date.parse("2026-12-24T08:00:00.000Z"),
            ),
        ).toEqual([
            {
                at: Date.parse("2026-12-24T00:00:00.000Z"),
                zones: ["Asia/Tokyo"],
                passed: true,
            },
            {
                at: Date.parse("2026-12-24T03:30:00.000Z"),
                zones: ["Asia/Kolkata"],
                passed: true,
            },
            {
                at: Date.parse("2026-12-24T08:00:00.000Z"),
                zones: ["Europe/Amsterdam", "Europe/Paris"],
                passed: false,
            },
        ]);
    });
});

describe("localTimeToInstant", () => {
    it.each([
        // Winter and summer time, on both sides of UTC.
        ["2026-12-24T09:00", "Europe/Amsterdam", "2026-12-24T08:00:00.000Z"],
        ["2026-07-24T09:00", "Europe/Amsterdam", "2026-07-24T07:00:00.000Z"],
        ["2026-12-24T09:00", "America/New_York", "2026-12-24T14:00:00.000Z"],
        ["2026-12-24T09:00", "UTC", "2026-12-24T09:00:00.000Z"],
        // Half and quarter hours.
        ["2026-12-24T09:00", "Asia/Kolkata", "2026-12-24T03:30:00.000Z"],
        ["2026-12-24T09:00", "Asia/Kathmandu", "2026-12-24T03:15:00.000Z"],
        // The far ends: a day apart at the same local time.
        ["2026-12-24T09:00", "Pacific/Kiritimati", "2026-12-23T19:00:00.000Z"],
        ["2026-12-24T09:00", "Pacific/Pago_Pago", "2026-12-24T20:00:00.000Z"],
        ["2026-12-24T00:00", "Europe/Amsterdam", "2026-12-23T23:00:00.000Z"],
    ])("puts %s in %s at %s", (localTime, zone, expected) => {
        expect(instant(localTime, zone)).toBe(expected);
    });

    it.each([
        // The Netherlands goes from 02:00 to 03:00 on 28 March 2027.
        ["2027-03-28T01:59", "Europe/Amsterdam", "2027-03-28T00:59:00.000Z"],
        ["2027-03-28T02:30", "Europe/Amsterdam", "2027-03-28T01:30:00.000Z"],
        ["2027-03-28T03:00", "Europe/Amsterdam", "2027-03-28T01:00:00.000Z"],
        ["2027-03-28T09:00", "Europe/Amsterdam", "2027-03-28T07:00:00.000Z"],
        // New York on 14 March 2027.
        ["2027-03-14T02:30", "America/New_York", "2027-03-14T07:30:00.000Z"],
        // Lord Howe Island moves by half an hour, on 3 October 2027.
        ["2027-10-03T02:15", "Australia/Lord_Howe", "2027-10-02T15:45:00.000Z"],
    ])("moves %s in %s forward out of a gap: %s", (localTime, zone, expected) => {
        expect(instant(localTime, zone)).toBe(expected);
    });

    it.each([
        // The Netherlands goes from 03:00 to 02:00 on 31 October 2027.
        ["2027-10-31T01:59", "Europe/Amsterdam", "2027-10-30T23:59:00.000Z"],
        ["2027-10-31T02:30", "Europe/Amsterdam", "2027-10-31T00:30:00.000Z"],
        ["2027-10-31T03:00", "Europe/Amsterdam", "2027-10-31T02:00:00.000Z"],
        ["2027-11-07T01:30", "America/New_York", "2027-11-07T05:30:00.000Z"],
    ])(
        "takes the first %s in %s when it comes twice: %s",
        (localTime, zone, expected) => {
            expect(instant(localTime, zone)).toBe(expected);
        },
    );
});

describe("keptSlotOfZone", () => {
    const createdAt = Date.parse("2026-12-24T08:00:00.000Z");
    const delivery = {
        mode: "local",
        localTime: "2026-12-25T09:00",
        ifPassed: "skip",
    } as const;
    const amsterdam = Date.parse("2026-12-25T08:00:00.000Z");
    const pagoPago = Date.parse("2026-12-25T20:00:00.000Z");

    it("keeps a zone in the slot it was given, whatever the data says now", () => {
        const kept = { "Europe/Amsterdam": pagoPago, "Asia/Tokyo": null };

        expect(keptSlotOfZone(kept, delivery, "Europe/Amsterdam", createdAt)).toBe(
            pagoPago,
        );
        expect(keptSlotOfZone(kept, delivery, "Asia/Tokyo", createdAt)).toBeNull();
    });

    it("gives a zone it did not know the nearest slot", () => {
        const kept = zoneSlotsOf(
            delivery,
            ["Europe/Amsterdam", "Pacific/Pago_Pago"],
            createdAt,
        );

        expect(keptSlotOfZone(kept, delivery, "Etc/GMT+12", createdAt)).toBe(
            pagoPago,
        );
        expect(keptSlotOfZone(kept, delivery, "Europe/London", createdAt)).toBe(
            amsterdam,
        );
        expect(
            keptSlotOfZone(kept, delivery, "Mars/Olympus_Mons", createdAt),
        ).toBeNull();
    });
});

describe("slotsOf", () => {
    const createdAt = Date.parse("2026-12-24T08:00:00.000Z");
    const zones = [
        "Europe/Amsterdam",
        "Europe/Paris",
        "Asia/Kolkata",
        "Asia/Tokyo",
        "America/New_York",
    ];

    it("puts zones that share a moment in one slot, earliest first", () => {
        expect(
            slotsOf(
                { mode: "local", localTime: "2026-12-25T09:00", ifPassed: "skip" },
                zones,
                createdAt,
            ),
        ).toEqual([
            { at: Date.parse("2026-12-25T00:00:00.000Z"), zones: ["Asia/Tokyo"] },
            { at: Date.parse("2026-12-25T03:30:00.000Z"), zones: ["Asia/Kolkata"] },
            {
                at: Date.parse("2026-12-25T08:00:00.000Z"),
                zones: ["Europe/Amsterdam", "Europe/Paris"],
            },
            {
                at: Date.parse("2026-12-25T14:00:00.000Z"),
                zones: ["America/New_York"],
            },
        ]);
    });

    it("leaves out zones where the time has passed with `skip`", () => {
        const slots = slotsOf(
            { mode: "local", localTime: "2026-12-24T09:00", ifPassed: "skip" },
            zones,
            createdAt,
        );

        // Amsterdam's moment is this very one, so it has not passed.
        expect(slots.flatMap((slot) => slot.zones)).toEqual([
            "Europe/Amsterdam",
            "Europe/Paris",
            "America/New_York",
        ]);
    });

    it("sends right away where the time has passed with `send`", () => {
        const slots = slotsOf(
            { mode: "local", localTime: "2026-12-24T08:30", ifPassed: "send" },
            zones,
            createdAt,
        );

        expect(slots).toEqual([
            {
                at: createdAt,
                zones: [
                    "Europe/Amsterdam",
                    "Europe/Paris",
                    "Asia/Kolkata",
                    "Asia/Tokyo",
                ],
            },
            {
                at: Date.parse("2026-12-24T13:30:00.000Z"),
                zones: ["America/New_York"],
            },
        ]);
    });

    it("is one slot for an instant, now without `at`", () => {
        expect(slotsOf({ mode: "instant" }, [], createdAt)).toEqual([
            { at: createdAt, zones: [] },
        ]);
        expect(
            slotsOf(
                { mode: "instant", at: "2026-12-26T10:00:00+01:00" },
                [],
                createdAt,
            ),
        ).toEqual([{ at: Date.parse("2026-12-26T09:00:00.000Z"), zones: [] }]);
    });

    it("passes over a zone the runtime does not know", () => {
        expect(
            slotsOf(
                { mode: "local", localTime: "2026-12-25T09:00", ifPassed: "skip" },
                ["Mars/Olympus_Mons", "UTC"],
                createdAt,
            ).flatMap((slot) => slot.zones),
        ).toEqual(["UTC"]);
    });

    it("works a zone's slot out again as it was made", () => {
        const delivery = {
            mode: "local",
            localTime: "2026-12-24T08:30",
            ifPassed: "send",
        } as const;

        for (const { at, zones: slotZones } of slotsOf(delivery, zones, createdAt)) {
            for (const zone of slotZones) {
                expect(slotOfZone(delivery, zone, createdAt)).toBe(at);
            }
        }
    });
});

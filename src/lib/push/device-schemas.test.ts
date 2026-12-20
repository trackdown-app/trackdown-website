import { describe, expect, it } from "vitest";
import {
    deviceTokenSchema,
    pushTopicSchema,
    registerDeviceInputSchema,
    removeDeviceInputSchema,
    timeZoneSchema,
} from "@/lib/push/device-schemas";

const token = "0123456789abcdef".repeat(4);

const body = {
    deviceToken: token,
    environment: "production",
    locale: "nl",
    timeZone: "Europe/Amsterdam",
    network: "nl",
    topics: ["news", "new-networks", "upcoming:nl"],
};

describe("deviceTokenSchema", () => {
    it.each([token, token.toUpperCase(), "ab".repeat(100)])("takes %s", (value) => {
        expect(deviceTokenSchema.safeParse(value).success).toBe(true);
    });

    it.each([
        ["too short", "ab".repeat(31)],
        ["too long", "ab".repeat(101)],
        ["an odd length", `${token}a`],
        ["not hex", `${"ab".repeat(31)}zz`],
        ["a path", `../${token}`],
    ])("refuses %s", (_, value) => {
        expect(deviceTokenSchema.safeParse(value).success).toBe(false);
    });
});

describe("timeZoneSchema", () => {
    it.each([
        "Europe/Amsterdam",
        "America/Argentina/Buenos_Aires",
        "UTC",
        "Etc/GMT+1",
    ])("takes %s", (zone) => {
        expect(timeZoneSchema.safeParse(zone).success).toBe(true);
    });

    it.each([
        "",
        "Mars/Olympus_Mons",
        "+01:00",
        "Europe/Amsterdam\n",
        "x".repeat(65),
    ])("refuses %j", (zone) => {
        expect(timeZoneSchema.safeParse(zone).success).toBe(false);
    });
});

describe("pushTopicSchema", () => {
    it("takes news, new networks and every network's and upcoming network's puzzles", () => {
        expect(pushTopicSchema.options).toEqual(
            expect.arrayContaining([
                "news",
                "new-networks",
                "upcoming:nl",
                "upcoming:be",
                "upcoming:de",
                "upcoming:jp",
            ]),
        );
    });

    it.each(["upcoming:zz", "upcoming:", "upcoming:NL", "everything"])(
        "refuses %s",
        (topic) => {
            expect(pushTopicSchema.safeParse(topic).success).toBe(false);
        },
    );
});

describe("registerDeviceInputSchema", () => {
    it("takes the app's body with the token from the path", () => {
        expect(registerDeviceInputSchema.parse(body)).toEqual(body);
    });

    it("takes no topics", () => {
        expect(
            registerDeviceInputSchema.safeParse({ ...body, topics: [] }).success,
        ).toBe(true);
    });

    it("takes a topic the server does not know, for the service to drop", () => {
        expect(
            registerDeviceInputSchema.safeParse({
                ...body,
                topics: ["news", "upcoming:zz", "weather"],
            }).success,
        ).toBe(true);
    });

    it.each([
        ["an unknown environment", { environment: "sandbox" }],
        ["an unknown locale", { locale: "es" }],
        ["a network the game has not", { network: "de" }],
        ["a missing time zone", { timeZone: undefined }],
        ["missing topics", { topics: undefined }],
        ["more than 20 topics", { topics: Array(21).fill("news") }],
        ["a topic that is not topic-shaped", { topics: ["News Today"] }],
        ["a topic over 40 characters", { topics: ["n".repeat(41)] }],
    ])("refuses %s", (_, change) => {
        expect(
            registerDeviceInputSchema.safeParse({ ...body, ...change }).success,
        ).toBe(false);
    });
});

describe("removeDeviceInputSchema", () => {
    it("takes only the token", () => {
        expect(removeDeviceInputSchema.parse({ deviceToken: token })).toEqual({
            deviceToken: token,
        });
        expect(removeDeviceInputSchema.safeParse({}).success).toBe(false);
    });
});

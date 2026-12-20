import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/api-error";
import type { RegisterDeviceInput } from "@/lib/push/device-schemas";
import {
    deviceStaleAfterMs,
    forgetRefusedDevice,
    pruneStaleDevices,
    registerDevice,
    removeDevice,
} from "@/lib/push/devices";
import type { DeviceContext } from "@/lib/push/devices";
import { FakeDeviceRedis } from "@/test/fake-device-redis";

const tokenA = "a".repeat(64);
const tokenB = "b".repeat(64);
const tokenC = "c".repeat(64);
const start = new Date("2026-12-01T12:00:00.000Z");
const day = 24 * 60 * 60 * 1000;

let redis: FakeDeviceRedis;
let now: Date;
let context: DeviceContext;

beforeEach(() => {
    redis = new FakeDeviceRedis();
    now = start;
    context = { redis: () => redis, now: () => now };
});

function device(overrides: Partial<RegisterDeviceInput> = {}): RegisterDeviceInput {
    return {
        deviceToken: tokenA,
        environment: "production",
        locale: "nl",
        timeZone: "Europe/Amsterdam",
        network: "nl",
        topics: ["news", "upcoming:nl"],
        ...overrides,
    };
}

describe("registerDevice", () => {
    it("keeps the device in its hash and its token in each set, in one transaction", async () => {
        await registerDevice(device(), context);

        expect(redis.transactions).toBe(1);
        expect(await redis.hgetall(`device:${tokenA}`)).toEqual({
            environment: "production",
            locale: "nl",
            timeZone: "Europe/Amsterdam",
            network: "nl",
            topics: "news,upcoming:nl",
            refreshedAt: String(start.getTime()),
        });
        expect(redis.members("topic:news")).toEqual([tokenA]);
        expect(redis.members("topic:upcoming:nl")).toEqual([tokenA]);
        expect(redis.members("devices:production")).toEqual([tokenA]);
        expect(redis.members("tz:Europe/Amsterdam")).toEqual([tokenA]);
        expect(redis.members("zones")).toEqual(["Europe/Amsterdam"]);
        expect(await redis.zscore("devices:seen", tokenA)).toBe(start.getTime());
    });

    it("moves the token between sets when its topics, environment or time zone change", async () => {
        await registerDevice(device(), context);
        await registerDevice(
            device({
                environment: "development",
                timeZone: "Europe/London",
                topics: ["new-networks", "upcoming:nl"],
            }),
            context,
        );

        expect(redis.members("topic:news")).toEqual([]);
        expect(redis.members("topic:new-networks")).toEqual([tokenA]);
        expect(redis.members("topic:upcoming:nl")).toEqual([tokenA]);
        expect(redis.members("devices:production")).toEqual([]);
        expect(redis.members("devices:development")).toEqual([tokenA]);
        expect(redis.members("tz:Europe/Amsterdam")).toEqual([]);
        expect(redis.members("tz:Europe/London")).toEqual([tokenA]);
        expect(redis.members("zones")).toEqual(["Europe/London"]);
    });

    it("keeps a zone in zones while another token is in it", async () => {
        await registerDevice(device(), context);
        await registerDevice(device({ deviceToken: tokenB }), context);
        await registerDevice(device({ timeZone: "Asia/Tokyo" }), context);

        expect(redis.members("tz:Europe/Amsterdam")).toEqual([tokenB]);
        expect(redis.members("zones")).toEqual(["Asia/Tokyo", "Europe/Amsterdam"]);
    });

    it("stores the token in lower case, each topic once and the zone's own spelling", async () => {
        await registerDevice(
            device({
                deviceToken: tokenA.toUpperCase(),
                timeZone: "europe/amsterdam",
                topics: ["upcoming:nl", "news", "news"],
            }),
            context,
        );

        expect(redis.members("tz:Europe/Amsterdam")).toEqual([tokenA]);
        expect(await redis.hgetall(`device:${tokenA}`)).toMatchObject({
            topics: "news,upcoming:nl",
            timeZone: "Europe/Amsterdam",
        });
    });

    it("takes a token out of a topic the app no longer knows", async () => {
        await registerDevice(device(), context);
        await redis.transaction([
            {
                op: "hset",
                key: `device:${tokenA}`,
                fields: { topics: "news,upcoming:xx" },
            },
            { op: "sadd", key: "topic:upcoming:xx", member: tokenA },
        ]);

        await registerDevice(device({ topics: [] }), context);

        expect(redis.members("topic:upcoming:xx")).toEqual([]);
        expect(redis.members("topic:news")).toEqual([]);
        expect(await redis.hgetall(`device:${tokenA}`)).toMatchObject({
            topics: "",
        });
    });

    it("drops tokens not refreshed for 60 days along the way", async () => {
        await registerDevice(device(), context);
        now = new Date(start.getTime() + 59 * day);
        await registerDevice(device({ deviceToken: tokenB }), context);

        now = new Date(start.getTime() + 61 * day);
        await registerDevice(
            device({ deviceToken: tokenC, timeZone: "Europe/Brussels" }),
            context,
        );

        expect(await redis.hgetall(`device:${tokenA}`)).toBeNull();
        expect(await redis.zscore("devices:seen", tokenA)).toBeNull();
        expect(redis.members("topic:news")).toEqual([tokenB, tokenC]);
        expect(redis.members("tz:Europe/Amsterdam")).toEqual([tokenB]);
        expect(redis.members("zones")).toEqual([
            "Europe/Amsterdam",
            "Europe/Brussels",
        ]);
    });

    it("answers service_unavailable without Redis, as on Preview", async () => {
        const preview: DeviceContext = { redis: () => null, now: () => now };

        await expect(registerDevice(device(), preview)).rejects.toMatchObject({
            code: "service_unavailable",
        });
        await expect(
            removeDevice({ deviceToken: tokenA }, preview),
        ).rejects.toBeInstanceOf(ApiError);
    });

    it("answers service_unavailable when Redis fails, and logs it", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(redis, "hgetall").mockRejectedValue(new Error("fetch failed"));

        await expect(registerDevice(device(), context)).rejects.toMatchObject({
            code: "service_unavailable",
        });
        expect(error).toHaveBeenCalledWith(
            "[push] Push device store failed",
            expect.objectContaining({ "error.type": "internal_error" }),
        );
    });
});

describe("removeDevice", () => {
    it("takes the token out of every set and leaves nothing behind", async () => {
        await registerDevice(device(), context);

        await removeDevice({ deviceToken: tokenA.toUpperCase() }, context);

        expect(redis.keys()).toEqual([]);
    });

    it("answers the same for a token it does not know", async () => {
        await registerDevice(device({ deviceToken: tokenB }), context);

        await removeDevice({ deviceToken: tokenA }, context);

        expect(redis.members("topic:news")).toEqual([tokenB]);
    });
});

describe("forgetRefusedDevice", () => {
    it("forgets a token APNs refused after its last refresh", async () => {
        await registerDevice(device(), context);

        expect(await forgetRefusedDevice(tokenA, start.getTime() + 1, context)).toBe(
            true,
        );
        expect(redis.keys()).toEqual([]);
    });

    it("keeps a token the app registered again after APNs refused it", async () => {
        await registerDevice(device(), context);

        expect(await forgetRefusedDevice(tokenA, start.getTime() - 1, context)).toBe(
            false,
        );
        expect(redis.members("topic:news")).toEqual([tokenA]);
    });
});

describe("pruneStaleDevices", () => {
    it("drops up to the limit, oldest first, and says how many", async () => {
        await registerDevice(device(), context);
        now = new Date(start.getTime() + day);
        await registerDevice(device({ deviceToken: tokenB }), context);
        now = new Date(start.getTime() + deviceStaleAfterMs + 2 * day);

        expect(await pruneStaleDevices(context, 1)).toBe(1);
        expect(redis.members("topic:news")).toEqual([tokenB]);
        expect(await pruneStaleDevices(context)).toBe(1);
        expect(redis.keys()).toEqual([]);
    });
});

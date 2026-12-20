import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/api-error";
import { z } from "@/lib/zod";
import { deviceRedisFromEnv } from "@/lib/push/device-redis";
import type { RegisterDeviceInput } from "@/lib/push/device-schemas";
import {
    deviceStaleAfterMs,
    forgetRefusedDevice,
    pruneStaleDevices,
    registerDevice,
    removeDevice,
} from "@/lib/push/devices";
import type { DeviceContext } from "@/lib/push/devices";
import { LuaDeviceRedis } from "@/test/lua-device-redis";

// The store's real Lua scripts, run on fengari over an in-memory Redis.

const tokenA = "a".repeat(64);
const tokenB = "b".repeat(64);
const tokenC = "c".repeat(64);
const start = new Date("2026-12-01T12:00:00.000Z");
const day = 24 * 60 * 60 * 1000;

let redis: LuaDeviceRedis;
let now: Date;
let context: DeviceContext;

beforeEach(() => {
    redis = new LuaDeviceRedis();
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
    it("keeps the device in its hash and its token in each set, in one script", async () => {
        await registerDevice(device(), context);

        expect(redis.evals).toBe(1);
        expect(redis.hash(`device:${tokenA}`)).toEqual({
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
        expect(redis.score("devices:seen", tokenA)).toBe(start.getTime());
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

    it("ends in the last registration's sets when two for one token race", async () => {
        await Promise.all([
            registerDevice(device({ topics: ["news"] }), context),
            registerDevice(device({ topics: ["new-networks"] }), context),
        ]);

        expect(redis.members("topic:news")).toEqual([]);
        expect(redis.members("topic:new-networks")).toEqual([tokenA]);
        expect(redis.hash(`device:${tokenA}`)).toMatchObject({
            topics: "new-networks",
        });
    });

    it("keeps a zone in zones while another token is in it", async () => {
        await registerDevice(device(), context);
        await registerDevice(device({ deviceToken: tokenB }), context);
        await registerDevice(device({ timeZone: "Asia/Tokyo" }), context);

        expect(redis.members("tz:Europe/Amsterdam")).toEqual([tokenB]);
        expect(redis.members("zones")).toEqual(["Asia/Tokyo", "Europe/Amsterdam"]);
    });

    it("stores the token in lower case, each known topic once and the zone's own spelling", async () => {
        await registerDevice(
            device({
                deviceToken: tokenA.toUpperCase(),
                timeZone: "europe/amsterdam",
                topics: ["upcoming:nl", "news", "news", "upcoming:zz", "weather"],
            }),
            context,
        );

        expect(redis.members("tz:Europe/Amsterdam")).toEqual([tokenA]);
        expect(redis.members("topic:upcoming:zz")).toEqual([]);
        expect(redis.members("topic:weather")).toEqual([]);
        expect(redis.hash(`device:${tokenA}`)).toMatchObject({
            topics: "news,upcoming:nl",
            timeZone: "Europe/Amsterdam",
        });
    });

    it("keeps a device with no topics in its environment and zone", async () => {
        await registerDevice(device(), context);
        await registerDevice(device({ topics: [] }), context);

        expect(redis.members("topic:news")).toEqual([]);
        expect(redis.members("devices:production")).toEqual([tokenA]);
        expect(redis.hash(`device:${tokenA}`)).toMatchObject({ topics: "" });
    });

    it("takes a token out of a topic the server no longer knows", async () => {
        await registerDevice(device(), context);
        redis.hashes.get(`device:${tokenA}`)?.set("topics", "news,upcoming:xx");
        redis.sets.set("topic:upcoming:xx", new Set([tokenA]));

        await registerDevice(device({ topics: [] }), context);

        expect(redis.members("topic:upcoming:xx")).toEqual([]);
        expect(redis.members("topic:news")).toEqual([]);
    });

    it("cleans up the sets a damaged hash still names", async () => {
        redis.hashes.set(
            `device:${tokenA}`,
            new Map([
                ["topics", "news"],
                ["timeZone", "Asia/Tokyo"],
            ]),
        );
        redis.sets.set("topic:news", new Set([tokenA]));
        redis.sets.set("tz:Asia/Tokyo", new Set([tokenA]));
        redis.sets.set("zones", new Set(["Asia/Tokyo"]));

        await registerDevice(device({ topics: [] }), context);

        expect(redis.members("topic:news")).toEqual([]);
        expect(redis.members("tz:Asia/Tokyo")).toEqual([]);
        expect(redis.members("zones")).toEqual(["Europe/Amsterdam"]);
    });

    it("drops tokens not refreshed for 60 days in the same script", async () => {
        await registerDevice(device(), context);
        now = new Date(start.getTime() + 59 * day);
        await registerDevice(device({ deviceToken: tokenB }), context);

        now = new Date(start.getTime() + 61 * day);
        const evals = redis.evals;
        await registerDevice(
            device({ deviceToken: tokenC, timeZone: "Europe/Brussels" }),
            context,
        );

        expect(redis.evals).toBe(evals + 1);
        expect(redis.hash(`device:${tokenA}`)).toBeNull();
        expect(redis.score("devices:seen", tokenA)).toBeNull();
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
        vi.spyOn(redis, "eval").mockRejectedValue(new Error("fetch failed"));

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

    it("checks and forgets in one script, so a registration cannot slip between", async () => {
        await registerDevice(device(), context);
        const evals = redis.evals;

        await forgetRefusedDevice(tokenA, start.getTime() + 1, context);

        expect(redis.evals).toBe(evals + 1);
    });
});

/** The commands of one request to Upstash's pipeline endpoint. */
function pipelineCommands(
    init: RequestInit | undefined,
): ReadonlyArray<ReadonlyArray<unknown>> {
    const body = typeof init?.body === "string" ? init.body : "[]";
    return z.array(z.array(z.unknown())).parse(JSON.parse(body));
}

describe("on Upstash", () => {
    it("sends each call as one EVAL over Upstash's REST API and reads its integer reply", async () => {
        vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.example.test");
        vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
        // Upstash's pipeline endpoint, which its client batches commands
        // through: a list of commands in, one `{ result }` per command out.
        const fetch = vi.fn((_url: unknown, init?: RequestInit) =>
            Promise.resolve(
                Response.json(pipelineCommands(init).map(() => ({ result: 1 }))),
            ),
        );
        vi.stubGlobal("fetch", fetch);
        const upstash: DeviceContext = {
            redis: deviceRedisFromEnv,
            now: () => now,
        };

        await registerDevice(device(), upstash);
        await removeDevice({ deviceToken: tokenA }, upstash);
        expect(await forgetRefusedDevice(tokenA, 0, upstash)).toBe(true);

        const commands = fetch.mock.calls.flatMap(([, init]) =>
            pipelineCommands(init),
        );
        expect(commands.map((command) => String(command[0]).toUpperCase())).toEqual([
            "EVAL",
            "EVAL",
            "EVAL",
        ]);
        expect(commands[0]).toContain(tokenA);
        expect(commands[0]).toContain("news,upcoming:nl");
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

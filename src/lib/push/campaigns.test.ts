import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApnsNotification, ApnsResult } from "@/lib/push/apns";
import {
    campaignAudienceSchema,
    createCampaignInputSchema,
} from "@/lib/push/campaign-schemas";
import type {
    CreateCampaignInput,
    TestNotificationInput,
} from "@/lib/push/campaign-schemas";
import {
    armCampaigns,
    cancelCampaign,
    countAudience,
    countBatchSize,
    createCampaign,
    expiresAfterMs,
    getCampaign,
    listCampaigns,
    listedCampaigns,
    overdueAfterMs,
    queueHorizonMs,
    sendSlot,
    sendTestNotification,
    sentKeptSeconds,
    slotLeaseMs,
} from "@/lib/push/campaigns";
import { beginScript } from "@/lib/push/campaign-scripts";
import type { CampaignContext } from "@/lib/push/campaigns";
import type { RegisterDeviceInput } from "@/lib/push/device-schemas";
import { registerDevice } from "@/lib/push/devices";
import type { SlotMessage } from "@/lib/push/qstash";
import { LuaDeviceRedis } from "@/test/lua-device-redis";

// The real Lua scripts on an in-memory Redis, with QStash and APNs faked.

const start = new Date("2026-12-24T08:00:00.000Z");
const day = 24 * 60 * 60 * 1000;
const tokens = {
    amsterdam: "a".repeat(64),
    tokyo: "b".repeat(64),
    newYork: "c".repeat(64),
};
const accepted: ApnsResult = { outcome: "sent", apnsId: "id-1" };
const busy: ApnsResult = {
    outcome: "failed",
    status: 503,
    reason: "ServiceUnavailable",
    retryable: true,
};
const timedOut: ApnsResult = {
    outcome: "failed",
    status: null,
    reason: "Timeout",
    retryable: false,
};

let redis: LuaDeviceRedis;
let now: Date;
let published: Array<SlotMessage>;
let unqueued: Array<string>;
let pushes: Array<ApnsNotification>;
let answer: (notification: ApnsNotification) => ApnsResult;
let publish: (messages: ReadonlyArray<SlotMessage>) => Promise<Array<string>>;
let context: CampaignContext;

beforeEach(async () => {
    redis = new LuaDeviceRedis();
    now = start;
    published = [];
    unqueued = [];
    pushes = [];
    answer = () => accepted;
    publish = (messages) => {
        published.push(...messages);
        return Promise.resolve(messages.map(({ slot }) => `msg-${slot}`));
    };
    context = {
        redis: () => redis,
        now: () => now,
        queue: () => ({
            publish: (messages) => publish(messages),
            cancel: (ids) => {
                unqueued.push(...ids);
                return Promise.resolve();
            },
        }),
        apns: () => ({
            sendAll: (notifications) => {
                pushes.push(...notifications);
                return Promise.resolve(notifications.map((one) => answer(one)));
            },
        }),
    };
    await register({ deviceToken: tokens.amsterdam });
    await register({
        deviceToken: tokens.tokyo,
        timeZone: "Asia/Tokyo",
        locale: "en",
        network: "ret",
        topics: ["new-networks"],
        environment: "development",
    });
    await register({
        deviceToken: tokens.newYork,
        timeZone: "America/New_York",
        locale: "fr",
        network: "be",
    });
});

function register(overrides: Partial<RegisterDeviceInput>): Promise<void> {
    return registerDevice(
        {
            deviceToken: tokens.amsterdam,
            environment: "production",
            locale: "nl",
            timeZone: "Europe/Amsterdam",
            network: "nl",
            topics: ["news"],
            ...overrides,
        },
        context,
    );
}

function input(overrides: Partial<CreateCampaignInput> = {}): CreateCampaignInput {
    return {
        content: {
            en: { title: "Hello", body: "A new network" },
            nl: { title: "Hallo", body: "Een nieuw netwerk" },
        },
        audience: { kind: "everyone" },
        link: "/ret",
        delivery: { mode: "instant" },
        ...overrides,
    };
}

function create(overrides: Partial<CreateCampaignInput> = {}) {
    return createCampaign(input(overrides), "bram", context);
}

function send(id: string, slot: number, lastAttempt = false) {
    return sendSlot({ id, slot, lastAttempt }, context);
}

function pushedTokens(): ReadonlyArray<string> {
    return pushes.map(({ deviceToken }) => deviceToken).sort();
}

const tomorrowNine: CreateCampaignInput["delivery"] = {
    mode: "local",
    localTime: "2026-12-25T09:00",
    ifPassed: "skip",
};

describe("createCampaign", () => {
    it("stores the campaign and queues a send-now right away", async () => {
        const campaign = await create();

        expect(campaign).toMatchObject({
            ...input(),
            createdBy: "bram",
            createdAt: start.getTime(),
            status: "scheduled",
            sentCount: 0,
            failedCount: 0,
            slots: [{ at: start.getTime(), state: "queued" }],
        });
        expect(published).toEqual([{ id: campaign.id, slot: start.getTime() }]);
        expect(redis.members("notifications:open")).toEqual([campaign.id]);
    });

    it("queues a message per moment, for every zone there is", async () => {
        const campaign = await create({ delivery: tomorrowNine });

        const slots = published.map(({ slot }) => slot);
        expect(new Set(slots).size).toBe(slots.length);
        expect(slots).toContain(Date.parse("2026-12-25T08:00:00.000Z"));
        // No device is in Kolkata yet; one that registers later still gets it.
        expect(slots).toContain(Date.parse("2026-12-25T03:30:00.000Z"));
        expect(campaign.slots).toHaveLength(slots.length);
    });

    it("leaves a slot more than 6 days away to the daily cron", async () => {
        const at = new Date(start.getTime() + queueHorizonMs + 1);

        const campaign = await create({
            delivery: { mode: "instant", at: at.toISOString() },
        });

        expect(published).toEqual([]);
        expect(campaign.slots).toEqual([{ at: at.getTime(), state: "pending" }]);
    });

    it("refuses a moment in the past, and one passed everywhere", async () => {
        await expect(
            create({ delivery: { mode: "instant", at: "2026-12-24T07:59:00Z" } }),
        ).rejects.toMatchObject({ code: "invalid_input" });
        await expect(
            create({
                delivery: {
                    mode: "local",
                    localTime: "2026-12-20T09:00",
                    ifPassed: "skip",
                },
            }),
        ).rejects.toMatchObject({ code: "invalid_input" });
        expect(redis.members("notifications:open")).toEqual([]);
    });

    it("cancels the campaign when QStash does not take it", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        publish = () => Promise.reject(new Error("fetch failed"));

        await expect(create()).rejects.toMatchObject({
            code: "service_unavailable",
        });

        expect(redis.members("notifications:open")).toEqual([]);
        publish = () => Promise.resolve([]);
        expect(await armCampaigns(context)).toEqual({
            queued: 0,
            missed: 0,
            failed: 0,
        });
    });

    it("never sends a campaign it reported as failed, even when Redis is down", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const evaluate = redis.eval.bind(redis);
        let down = false;
        vi.spyOn(redis, "eval").mockImplementation((script, keys, args) =>
            down
                ? Promise.reject(new Error("fetch failed"))
                : evaluate(script, keys, args),
        );
        const queueAll = publish;
        publish = (messages) => {
            down = true;
            return queueAll(messages);
        };

        await expect(create()).rejects.toMatchObject({
            code: "service_unavailable",
        });
        down = false;

        expect(unqueued).toEqual([`msg-${start.getTime()}`]);
        now = new Date(start.getTime() + day);
        expect(await armCampaigns(context)).toEqual({
            queued: 0,
            missed: 0,
            failed: 0,
        });
        // Its message, had QStash kept it, finds a draft.
        await expect(
            send(published[0]?.id ?? "", start.getTime()),
        ).rejects.toMatchObject({ code: "service_unavailable" });
        expect(pushes).toEqual([]);
    });

    it("is unavailable without Redis, QStash or APNs, as on Preview", async () => {
        for (const missing of [
            { redis: () => null },
            { queue: () => null },
            { apns: () => null },
        ]) {
            await expect(
                createCampaign(input(), "bram", { ...context, ...missing }),
            ).rejects.toMatchObject({ code: "service_unavailable" });
        }
    });
});

describe("sendSlot", () => {
    it("sends each device its language and the app's payload, and counts", async () => {
        const { id } = await create();

        expect(await send(id, start.getTime())).toBe("sent");

        expect(pushedTokens()).toEqual(Object.values(tokens));
        expect(
            pushes.find(({ deviceToken }) => deviceToken === tokens.amsterdam),
        ).toEqual({
            deviceToken: tokens.amsterdam,
            environment: "production",
            payload: {
                aps: {
                    alert: { title: "Hallo", body: "Een nieuw netwerk" },
                    sound: "default",
                },
                link: "/ret",
                notificationId: id,
            },
            collapseId: id,
            expiresAt: new Date(start.getTime() + expiresAfterMs),
        });
        // French is not written, so it falls back to English.
        expect(
            pushes.find(({ deviceToken }) => deviceToken === tokens.newYork)?.payload
                .aps["alert"],
        ).toEqual({ title: "Hello", body: "A new network" });
        expect(redis.hash(`notification:${id}`)).toMatchObject({
            status: "sent",
            sent: "3",
            failed: "0",
        });
        expect(redis.members("notifications:open")).toEqual([]);
        expect(redis.expiries.get(`notification:${id}:sent`)).toBe(sentKeptSeconds);
    });

    it.each([
        [{ topics: ["news"] }, [tokens.amsterdam, tokens.newYork]],
        [{ topics: ["news", "new-networks"] }, Object.values(tokens)],
        [{ networks: ["ret", "be"] }, [tokens.tokyo, tokens.newYork]],
        [{ locales: ["nl"] }, [tokens.amsterdam]],
        [{ topics: ["news"], networks: ["be", "ret"] }, [tokens.newYork]],
        [{ topics: ["upcoming:de"] }, []],
    ])("sends only to the audience %j", async (filter, expected) => {
        const { id } = await createCampaign(
            createCampaignInputSchema.parse({
                ...input(),
                audience: { kind: "filtered", ...filter },
            }),
            "bram",
            context,
        );

        await send(id, start.getTime());

        expect(pushedTokens()).toEqual(expected);
    });

    it("sends a local slot to its zones only, as the devices are now", async () => {
        const { id } = await create({ delivery: tomorrowNine });
        // Moved after the campaign was made.
        await register({
            deviceToken: tokens.newYork,
            timeZone: "Europe/Paris",
        });

        await send(id, Date.parse("2026-12-25T08:00:00.000Z"));

        expect(pushedTokens()).toEqual([tokens.amsterdam, tokens.newYork]);
        expect(redis.hash(`notification:${id}`)).toMatchObject({
            status: "sending",
            sent: "2",
        });
    });

    it("never sends to a device twice, even one that moved to a later zone", async () => {
        const { id } = await create({ delivery: tomorrowNine });
        await send(id, Date.parse("2026-12-25T08:00:00.000Z"));
        await register({ timeZone: "America/New_York" });

        await send(id, Date.parse("2026-12-25T14:00:00.000Z"));

        expect(pushedTokens()).toEqual([tokens.amsterdam, tokens.newYork]);
    });

    it("sends once when QStash delivers a slot twice, also at once", async () => {
        const { id } = await create();

        const outcomes = await Promise.allSettled([
            send(id, start.getTime()),
            send(id, start.getTime()),
        ]);

        // The second is told to come back later.
        expect(outcomes.map(({ status }) => status)).toEqual([
            "fulfilled",
            "rejected",
        ]);
        expect(await send(id, start.getTime())).toBe("done");
        expect(pushedTokens()).toEqual(Object.values(tokens));
        expect(redis.hash(`notification:${id}`)).toMatchObject({ sent: "3" });
    });

    it("retries only the pushes APNs certainly did not take", async () => {
        const { id } = await create();
        answer = ({ deviceToken }) => {
            if (deviceToken === tokens.tokyo) {
                return busy;
            }
            return deviceToken === tokens.newYork ? timedOut : accepted;
        };

        await expect(send(id, start.getTime())).rejects.toMatchObject({
            code: "service_unavailable",
        });
        expect(redis.hash(`notification:${id}`)).toMatchObject({
            status: "sending",
            sent: "1",
            failed: "1",
        });
        pushes = [];
        answer = () => accepted;

        expect(await send(id, start.getTime())).toBe("sent");
        expect(pushedTokens()).toEqual([tokens.tokyo]);
        expect(redis.hash(`notification:${id}`)).toMatchObject({
            status: "sent",
            sent: "2",
            failed: "1",
        });
    });

    it("does not let a second delivery finish a slot whose pushes are given back", async () => {
        const { id } = await create();
        const { apns } = context;
        let second: Promise<unknown> = Promise.resolve();
        answer = () => busy;
        const overlapping: CampaignContext = {
            ...context,
            apns: () => ({
                sendAll: async (notifications) => {
                    second = send(id, start.getTime()).catch(
                        (error: unknown) => error,
                    );
                    await second;
                    return (await apns()?.sendAll(notifications)) ?? [];
                },
            }),
        };

        await expect(
            sendSlot({ id, slot: start.getTime(), lastAttempt: false }, overlapping),
        ).rejects.toMatchObject({ code: "service_unavailable" });
        expect(await second).toMatchObject({ code: "service_unavailable" });
        answer = () => accepted;

        expect(await send(id, start.getTime())).toBe("sent");
        expect(redis.hash(`notification:${id}`)).toMatchObject({
            sent: "3",
            failed: "0",
        });
    });

    it("takes over a slot whose run died once its lease has ended", async () => {
        const { id } = await create();
        const slot = String(start.getTime());
        await redis.eval(
            beginScript,
            [],
            [id, slot, "dead", slot, String(start.getTime() + slotLeaseMs)],
        );

        await expect(send(id, start.getTime())).rejects.toMatchObject({
            code: "service_unavailable",
        });
        now = new Date(start.getTime() + slotLeaseMs);

        expect(await send(id, start.getTime())).toBe("sent");
    });

    it("sends and counts once when the Redis client repeats every call", async () => {
        const { id } = await create();
        const evaluate = redis.eval.bind(redis);
        vi.spyOn(redis, "eval").mockImplementation(async (script, keys, args) => {
            // The first answer was lost, though the script ran.
            await evaluate(script, keys, args);
            return evaluate(script, keys, args);
        });

        expect(await send(id, start.getTime())).toBe("sent");

        expect(pushedTokens()).toEqual(Object.values(tokens));
        expect(redis.hash(`notification:${id}`)).toMatchObject({
            status: "sent",
            sent: "3",
            failed: "0",
        });
    });

    it.each([
        { kind: "everyone" } as const,
        { kind: "filtered", locales: ["nl"] } as const,
    ])("passes over a device without topics for %j", async (audience) => {
        await register({ topics: [] });
        const { id } = await createCampaign(
            createCampaignInputSchema.parse({ ...input(), audience }),
            "bram",
            context,
        );

        await send(id, start.getTime());

        expect(pushedTokens()).not.toContain(tokens.amsterdam);
    });

    it("sends to a zone that was not known when the campaign was made", async () => {
        // Bun lists the zone below; Node, which runs the site, does not.
        const zones = Intl.supportedValuesOf("timeZone");
        vi.spyOn(Intl, "supportedValuesOf").mockReturnValue(
            zones.filter((zone) => zone !== "Etc/GMT+12"),
        );
        const { id } = await create({ delivery: tomorrowNine });
        await register({ timeZone: "Etc/GMT+12" });

        // Pago Pago's slot, the nearest there is.
        await send(id, Date.parse("2026-12-25T20:00:00.000Z"));

        expect(pushedTokens()).toEqual([tokens.amsterdam]);
    });

    it("misses a local time that is long over instead of sending at night", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const { id } = await create({ delivery: tomorrowNine });
        const slot = Date.parse("2026-12-25T08:00:00.000Z");
        now = new Date(slot + overdueAfterMs + 1);

        expect(await send(id, slot)).toBe("missed");
        expect(await send(id, slot)).toBe("done");
        expect(pushes).toEqual([]);
    });

    it("counts them as failed on the last attempt", async () => {
        const { id } = await create();
        answer = () => busy;

        expect(await send(id, start.getTime(), true)).toBe("sent");

        expect(redis.hash(`notification:${id}`)).toMatchObject({
            status: "sent",
            sent: "0",
            failed: "3",
        });
    });

    it("does not send again when the counts could not be written", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const { id } = await create();
        const evaluate = redis.eval.bind(redis);
        const spy = vi
            .spyOn(redis, "eval")
            .mockImplementation((script, keys, args) =>
                script.includes("HINCRBY")
                    ? Promise.reject(new Error("fetch failed"))
                    : evaluate(script, keys, args),
            );
        await expect(send(id, start.getTime())).rejects.toMatchObject({
            code: "service_unavailable",
        });
        spy.mockRestore();

        await send(id, start.getTime());

        expect(pushedTokens()).toEqual(Object.values(tokens));
    });

    it("answers `missing` for a campaign or slot it does not know", async () => {
        const { id } = await create();

        expect(await send(crypto.randomUUID(), start.getTime())).toBe("missing");
        expect(await send(id, 1)).toBe("missing");
        expect(pushes).toEqual([]);
    });
});

describe("cancelCampaign", () => {
    it("deletes the queued messages, and a slot that still arrives sends nothing", async () => {
        const { id } = await create();

        const cancelled = await cancelCampaign(id, context);

        expect(cancelled.status).toBe("cancelled");
        expect(unqueued).toEqual([`msg-${start.getTime()}`]);
        expect(redis.members("notifications:open")).toEqual([]);
        expect(await send(id, start.getTime())).toBe("cancelled");
        expect(pushes).toEqual([]);
    });

    it("keeps a delivered slot's counts and deletes only the rest", async () => {
        const { id, slots } = await create({ delivery: tomorrowNine });
        const sent = Date.parse("2026-12-25T08:00:00.000Z");
        await send(id, sent);

        const cancelled = await cancelCampaign(id, context);

        expect(cancelled).toMatchObject({ status: "cancelled", sentCount: 1 });
        expect(unqueued).toHaveLength(slots.length - 1);
        expect(unqueued).not.toContain(`msg-${sent}`);
    });

    it("stops a slot at its next batch", async () => {
        for (let index = 0; index < 250; index += 1) {
            await register({ deviceToken: index.toString(16).padStart(64, "0") });
        }
        const { id } = await create();
        const { apns } = context;
        const cancelling: CampaignContext = {
            ...context,
            apns: () => ({
                sendAll: async (notifications) => {
                    await cancelCampaign(id, context);
                    return (await apns()?.sendAll(notifications)) ?? [];
                },
            }),
        };

        expect(
            await sendSlot(
                { id, slot: start.getTime(), lastAttempt: false },
                cancelling,
            ),
        ).toBe("cancelled");

        expect(pushes).toHaveLength(200);
        expect(redis.hash(`notification:${id}`)).toMatchObject({
            status: "cancelled",
            sent: "200",
        });
    });

    it("takes messages back when it was cancelled while they were queued", async () => {
        publish = async (messages) => {
            await cancelCampaign(messages[0]?.id ?? "", context);
            return messages.map(({ slot }) => `msg-${slot}`);
        };

        const campaign = await create();

        expect(campaign.status).toBe("cancelled");
        expect(unqueued).toEqual([`msg-${start.getTime()}`]);
    });

    it("leaves a sent campaign as it is, and knows no other", async () => {
        const { id } = await create();
        await send(id, start.getTime());

        expect((await cancelCampaign(id, context)).status).toBe("sent");
        await expect(
            cancelCampaign(crypto.randomUUID(), context),
        ).rejects.toMatchObject({ code: "not_found" });
    });
});

describe("listCampaigns", () => {
    it("answers every campaign as it is now, newest first", async () => {
        const first = await create();
        now = new Date(start.getTime() + 1000);
        const second = await create({ delivery: tomorrowNine });
        await send(first.id, start.getTime());

        expect(await listCampaigns(context)).toEqual([
            await getCampaign(second.id, context),
            await getCampaign(first.id, context),
        ]);
        expect((await listCampaigns(context)).map(({ status }) => status)).toEqual([
            "scheduled",
            "sent",
        ]);
    });

    it("keeps an older one that is still open, past the newest", async () => {
        const open = await create({ delivery: tomorrowNine });
        const over = await create();
        await cancelCampaign(over.id, context);
        for (let index = 1; index <= listedCampaigns; index += 1) {
            now = new Date(start.getTime() + index);
            const { id } = await create();
            await cancelCampaign(id, context);
        }

        const ids = (await listCampaigns(context)).map(({ id }) => id);

        expect(ids).toHaveLength(listedCampaigns + 1);
        expect(ids.at(-1)).toBe(open.id);
        expect(ids).not.toContain(over.id);
    });

    it("leaves out one it cannot read, and is empty without any", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        expect(await listCampaigns(context)).toEqual([]);
        const damaged = await create();
        const { id } = await create();
        redis.hashes.get(`notification:${damaged.id}`)?.set("definition", "{}");

        expect((await listCampaigns(context)).map((each) => each.id)).toEqual([id]);
    });
});

describe("countAudience", () => {
    it.each([
        [{ kind: "everyone" }, 3],
        [{ kind: "filtered", topics: ["news"] }, 2],
        [{ kind: "filtered", topics: ["news", "new-networks"] }, 3],
        [{ kind: "filtered", topics: ["news"], networks: ["be", "ret"] }, 1],
        [{ kind: "filtered", locales: ["nl"] }, 1],
        [{ kind: "filtered", topics: ["upcoming:de"] }, 0],
    ])("counts who %j would reach", async (audience, total) => {
        // Asked for nothing, so never counted.
        await register({ deviceToken: "d".repeat(64), topics: [] });
        const parsed = campaignAudienceSchema.parse(audience);

        expect((await countAudience(parsed, context)).total).toBe(total);

        const { id } = await create({ audience: parsed });
        await send(id, start.getTime());
        expect(pushes).toHaveLength(total);
    });

    it("counts per time zone", async () => {
        await register({ deviceToken: "d".repeat(64) });

        expect((await countAudience({ kind: "everyone" }, context)).zones).toEqual([
            { zone: "America/New_York", devices: 1 },
            { zone: "Asia/Tokyo", devices: 1 },
            { zone: "Europe/Amsterdam", devices: 2 },
        ]);
    });

    it("counts a large audience in batches", async () => {
        const known = redis.hashes.get(`device:${tokens.amsterdam}`);
        const devices = redis.sets.get("devices:production");
        if (known == null || devices == null) {
            throw new Error("the device is not stored");
        }
        for (let index = 0; index < countBatchSize; index += 1) {
            const token = index.toString(16).padStart(64, "0");
            redis.hashes.set(`device:${token}`, known);
            devices.add(token);
        }
        const before = redis.evals;

        const { total, zones } = await countAudience({ kind: "everyone" }, context);

        expect(total).toBe(countBatchSize + 3);
        expect(zones).toContainEqual({
            zone: "Europe/Amsterdam",
            devices: countBatchSize + 1,
        });
        // The tokens, then two batches.
        expect(redis.evals - before).toBe(3);
    });
});

describe("sendTestNotification", () => {
    const test: TestNotificationInput = {
        deviceToken: "E".repeat(64),
        environment: "development",
        locale: "nl",
        content: input().content,
        link: "/ret",
    };

    it("sends one device the campaign's own payload and keeps nothing", async () => {
        const before = redis.keys();

        expect(await sendTestNotification(test, context)).toEqual({
            outcome: "sent",
        });

        expect(pushes).toHaveLength(1);
        expect(pushes[0]).toMatchObject({
            deviceToken: "e".repeat(64),
            environment: "development",
            payload: {
                aps: { alert: { title: "Hallo", body: "Een nieuw netwerk" } },
                link: "/ret",
            },
        });
        expect(redis.keys()).toEqual(before);
    });

    it("uses the environment a known device registered with", async () => {
        await sendTestNotification(
            { ...test, deviceToken: tokens.amsterdam },
            context,
        );

        expect(pushes[0]?.environment).toBe("production");
    });

    it("says why APNs refused it", async () => {
        answer = () => ({ outcome: "invalid-token", reason: "BadDeviceToken" });
        expect(await sendTestNotification(test, context)).toEqual({
            outcome: "invalid-token",
            reason: "BadDeviceToken",
        });

        answer = () => busy;
        expect(await sendTestNotification(test, context)).toEqual({
            outcome: "failed",
            reason: "ServiceUnavailable",
        });
    });
});

describe("armCampaigns", () => {
    it("queues a slot once it is within 6 days, and only once", async () => {
        const at = start.getTime() + 8 * day;
        const { id } = await create({
            delivery: { mode: "instant", at: new Date(at).toISOString() },
        });

        now = new Date(start.getTime() + day);
        expect(await armCampaigns(context)).toEqual({
            queued: 0,
            missed: 0,
            failed: 0,
        });
        now = new Date(start.getTime() + 2 * day);
        expect(await armCampaigns(context)).toEqual({
            queued: 1,
            missed: 0,
            failed: 0,
        });
        now = new Date(start.getTime() + 3 * day);
        expect(await armCampaigns(context)).toEqual({
            queued: 0,
            missed: 0,
            failed: 0,
        });

        expect(published).toEqual([{ id, slot: at }]);
    });

    it("publishes an overdue slot again, but not one QStash still retries", async () => {
        const { id } = await create();
        published = [];

        now = new Date(start.getTime() + overdueAfterMs);
        expect(await armCampaigns(context)).toEqual({
            queued: 0,
            missed: 0,
            failed: 0,
        });
        now = new Date(start.getTime() + overdueAfterMs + 1);
        expect(await armCampaigns(context)).toEqual({
            queued: 1,
            missed: 0,
            failed: 0,
        });

        expect(published).toEqual([{ id, slot: start.getTime() }]);
    });

    it("gives up on local times that are over, which ends the campaign", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const { id, slots } = await create({ delivery: tomorrowNine });
        published = [];
        now = new Date(start.getTime() + 3 * day);

        expect(await armCampaigns(context)).toEqual({
            queued: 0,
            missed: slots.length,
            failed: 0,
        });

        expect(published).toEqual([]);
        expect(await getCampaign(id, context)).toMatchObject({
            status: "sent",
            sentCount: 0,
        });
        expect(redis.members("notifications:open")).toEqual([]);
    });

    it("goes on with the next campaign when one fails", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const first = await create();
        const second = await create();
        published = [];
        now = new Date(start.getTime() + day);
        const queueAll = publish;
        publish = (messages) =>
            messages[0]?.id === first.id
                ? Promise.reject(new Error("fetch failed"))
                : queueAll(messages);

        expect(await armCampaigns(context)).toEqual({
            queued: 1,
            missed: 0,
            failed: 1,
        });
        expect(published.map(({ id }) => id)).toEqual([second.id]);
    });
});

describe("createCampaignInputSchema", () => {
    it.each([
        { link: "https://example.com" },
        { link: "//example.com" },
        { link: "/\\example.com" },
        { content: { nl: { title: "Hallo", body: "Zonder Engels" } } },
        { audience: { kind: "filtered" } },
        { audience: { kind: "filtered", topics: [] } },
        { delivery: { mode: "instant", at: "2026-12-25T09:00" } },
        {
            delivery: {
                mode: "local",
                localTime: "2026-02-30T09:00",
                ifPassed: "skip",
            },
        },
        {
            delivery: {
                mode: "local",
                localTime: "2026-12-25T24:30",
                ifPassed: "skip",
            },
        },
    ])("refuses %j", (overrides) => {
        expect(
            createCampaignInputSchema.safeParse({ ...input(), ...overrides })
                .success,
        ).toBe(false);
    });

    it("takes a path on the site", () => {
        for (const link of ["/", "/ret", "/nl/archief/150"]) {
            expect(
                createCampaignInputSchema.safeParse(input({ link })).success,
            ).toBe(true);
        }
    });
});

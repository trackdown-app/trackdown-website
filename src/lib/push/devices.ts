// Marks this module server-only: it reads and writes the push device store.
import "@tanstack/react-start/server-only";
import { z } from "@/lib/zod";
import { ApiError } from "@/lib/api/api-error";
import { errorAttributes } from "@/lib/logging/attributes";
import { createLogger } from "@/lib/logging/logger";
import { deviceRedisFromEnv } from "@/lib/push/device-redis";
import type { DeviceCommand, DeviceRedis } from "@/lib/push/device-redis";
import type {
    RegisterDeviceInput,
    RemoveDeviceInput,
} from "@/lib/push/device-schemas";

// The devices the iOS app registers for push notifications, kept in Upstash
// Redis (docs/push.md#the-redis-keys): a hash per token and a set per topic,
// APNs environment and time zone, so a sender reads exactly the tokens it
// needs. A change of topics or time zone moves the token between sets.

/** A token not refreshed for this long (60 days) is dropped. */
export const deviceStaleAfterMs = 60 * 24 * 60 * 60 * 1000;

/** How many stale tokens one registration drops along the way. */
const pruneBatchSize = 25;

const log = createLogger("push");

/** The hash of one token: its environment, locale, time zone, network and topics. */
export function deviceKey(token: string): string {
    return `device:${token}`;
}

/** The set of the tokens subscribed to `topic`. */
export function topicKey(topic: string): string {
    return `topic:${topic}`;
}

/** The set of the tokens of one APNs environment. */
export function environmentKey(environment: string): string {
    return `devices:${environment}`;
}

/** The set of the tokens in time zone `zone`. */
export function zoneKey(zone: string): string {
    return `tz:${zone}`;
}

/** The set of every time zone that has a token. */
export const zonesKey = "zones";

/** The sorted set of every token, scored by when it was last refreshed (ms). */
export const seenKey = "devices:seen";

/** What the store needs: Redis (`null` without one, as on Preview) and the time. */
export type DeviceContext = {
    redis: () => DeviceRedis | null;
    now: () => Date;
};

/** The real store, from the server's environment. */
export const deviceContext: DeviceContext = {
    redis: deviceRedisFromEnv,
    now: () => new Date(),
};

/**
 * A device as the hash keeps it. Read back loosely: a topic the schema has
 * since dropped must still leave its set.
 */
const storedDeviceSchema = z.object({
    environment: z.string(),
    locale: z.string(),
    timeZone: z.string(),
    network: z.string(),
    topics: z.string(),
    refreshedAt: z.string(),
});

type StoredDevice = {
    environment: string;
    locale: string;
    timeZone: string;
    network: string;
    topics: ReadonlyArray<string>;
};

/** The runtime's own spelling of a valid zone: `europe/amsterdam` is `Europe/Amsterdam`. */
function canonicalTimeZone(zone: string): string {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions()
        .timeZone;
}

/** Every set `device` belongs to. */
function memberships(device: StoredDevice): ReadonlyArray<string> {
    return [
        ...device.topics.map(topicKey),
        environmentKey(device.environment),
        zoneKey(device.timeZone),
    ];
}

async function readDevice(
    redis: DeviceRedis,
    token: string,
): Promise<StoredDevice | null> {
    const fields = await redis.hgetall(deviceKey(token));
    const parsed = storedDeviceSchema.safeParse(fields);
    if (!parsed.success) {
        return null;
    }
    const { refreshedAt: _refreshedAt, topics, ...rest } = parsed.data;
    return {
        ...rest,
        topics: topics.split(",").filter((topic) => topic !== ""),
    };
}

/** The Redis of `context`, or `service_unavailable` when it has none. */
function redisOf(context: DeviceContext): DeviceRedis {
    const redis = context.redis();
    if (redis == null) {
        throw new ApiError(
            "service_unavailable",
            "push notifications are not available on this deployment; try again later",
        );
    }
    return redis;
}

/** `run`, with a store failure answered `service_unavailable` instead of a 500. */
async function withStore<T>(run: () => Promise<T>): Promise<T> {
    try {
        return await run();
    } catch (error) {
        if (error instanceof ApiError) {
            throw error;
        }
        log.error("Push device store failed", errorAttributes(error));
        throw new ApiError(
            "service_unavailable",
            "the push device store did not answer; try again later",
        );
    }
}

/**
 * Removes `token` from its hash and every set, and its time zone from
 * `zones` once no other token has it. With `notSeenSince`, only when the
 * token was last refreshed at or before that time (ms), so a token
 * registered again meanwhile stays.
 */
async function forgetDevice(
    redis: DeviceRedis,
    token: string,
    notSeenSince?: number,
): Promise<boolean> {
    if (notSeenSince != null) {
        const seen = await redis.zscore(seenKey, token);
        if (seen != null && seen > notSeenSince) {
            return false;
        }
    }
    const before = await readDevice(redis, token);
    const commands: Array<DeviceCommand> = [
        ...(before == null ? [] : memberships(before)).map((key): DeviceCommand => ({
            op: "srem",
            key,
            member: token,
        })),
        { op: "del", key: deviceKey(token) },
        { op: "zrem", key: seenKey, member: token },
    ];
    await redis.transaction(commands);
    if (before != null) {
        await redis.sremIfEmpty(zoneKey(before.timeZone), zonesKey, before.timeZone);
    }
    return true;
}

/**
 * `PUT /api/v1/devices/{deviceToken}`: stores the device and moves its token
 * into the sets of its topics, environment and time zone, and out of those
 * it left. Registering again refreshes the token, so it is not dropped as
 * stale. Drops a few stale tokens along the way.
 */
export async function registerDevice(
    input: RegisterDeviceInput,
    context: DeviceContext = deviceContext,
): Promise<void> {
    const redis = redisOf(context);
    const token = input.deviceToken.toLowerCase();
    const now = context.now().getTime();
    const after: StoredDevice = {
        environment: input.environment,
        locale: input.locale,
        timeZone: canonicalTimeZone(input.timeZone),
        network: input.network,
        topics: [...new Set(input.topics)].sort(),
    };
    await withStore(async () => {
        const before = await readDevice(redis, token);
        const kept = new Set(memberships(after));
        const left = before == null ? [] : memberships(before);
        const commands: Array<DeviceCommand> = [
            ...left
                .filter((key) => !kept.has(key))
                .map((key): DeviceCommand => ({ op: "srem", key, member: token })),
            // Every set again, not only the new ones: a set that lost the
            // token to a race gets it back on the next refresh.
            ...[...kept].map((key): DeviceCommand => ({
                op: "sadd",
                key,
                member: token,
            })),
            { op: "sadd", key: zonesKey, member: after.timeZone },
            { op: "del", key: deviceKey(token) },
            {
                op: "hset",
                key: deviceKey(token),
                fields: {
                    environment: after.environment,
                    locale: after.locale,
                    timeZone: after.timeZone,
                    network: after.network,
                    topics: after.topics.join(","),
                    refreshedAt: String(now),
                },
            },
            { op: "zadd", key: seenKey, score: now, member: token },
        ];
        await redis.transaction(commands);
        if (before != null && before.timeZone !== after.timeZone) {
            await redis.sremIfEmpty(
                zoneKey(before.timeZone),
                zonesKey,
                before.timeZone,
            );
        }
    });
    try {
        await pruneStaleDevices(context, pruneBatchSize);
    } catch (error) {
        // The registration itself is stored; the next one prunes again.
        log.warn("Push device pruning failed", errorAttributes(error));
    }
}

/**
 * `DELETE /api/v1/devices/{deviceToken}`: forgets the device. A token the
 * store does not know is already forgotten, so it answers the same.
 */
export async function removeDevice(
    input: RemoveDeviceInput,
    context: DeviceContext = deviceContext,
): Promise<void> {
    const redis = redisOf(context);
    await withStore(() => forgetDevice(redis, input.deviceToken.toLowerCase()));
}

/**
 * Forgets a token APNs refused (`410 Unregistered`, `400 BadDeviceToken`),
 * unless the app registered it again after `refusedAt` (ms). Answers
 * whether it was forgotten.
 */
export async function forgetRefusedDevice(
    token: string,
    refusedAt: number,
    context: DeviceContext = deviceContext,
): Promise<boolean> {
    return forgetDevice(redisOf(context), token.toLowerCase(), refusedAt);
}

/**
 * Drops up to `limit` tokens not refreshed for `deviceStaleAfterMs`, oldest
 * first, and answers how many it dropped.
 */
export async function pruneStaleDevices(
    context: DeviceContext = deviceContext,
    limit = 100,
): Promise<number> {
    const redis = redisOf(context);
    const cutoff = context.now().getTime() - deviceStaleAfterMs;
    const stale = await redis.zrangeByScore(seenKey, cutoff, limit);
    let dropped = 0;
    for (const token of stale) {
        if (await forgetDevice(redis, token, cutoff)) {
            dropped += 1;
        }
    }
    return dropped;
}

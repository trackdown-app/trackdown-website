// Marks this module server-only: it reads and writes the push device store.
import "@tanstack/react-start/server-only";
import { z } from "@/lib/zod";
import { ApiError } from "@/lib/api/api-error";
import { errorAttributes } from "@/lib/logging/attributes";
import { createLogger } from "@/lib/logging/logger";
import { deviceRedisFromEnv } from "@/lib/push/device-redis";
import type { DeviceRedis } from "@/lib/push/device-redis";
import { pushTopicSchema } from "@/lib/push/device-schemas";
import type {
    RegisterDeviceInput,
    RemoveDeviceInput,
} from "@/lib/push/device-schemas";
import {
    forgetScript,
    pruneScript,
    registerScript,
} from "@/lib/push/device-scripts";

// The devices the iOS app registers for push notifications, kept in Upstash
// Redis (docs/push.md#the-redis-keys): a hash per token and a set per topic,
// APNs environment and time zone, so a sender reads exactly the tokens it
// needs. Every change runs as one Lua script (`device-scripts.ts`), so a
// change of topics or time zone moves the token between sets atomically.

/** A token not refreshed for this long (60 days) is dropped. */
export const deviceStaleAfterMs = 60 * 24 * 60 * 60 * 1000;

/** How many stale tokens one registration drops along the way. */
const pruneBatchSize = 25;

const log = createLogger("push");

/** A script's integer reply; Upstash answers it as a number. */
const countSchema = z.coerce.number().int().nonnegative();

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

/** The runtime's own spelling of a valid zone: `europe/amsterdam` is `Europe/Amsterdam`. */
function canonicalTimeZone(zone: string): string {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions()
        .timeZone;
}

/** The topics of `topics` the server knows, each once, sorted; the rest are dropped. */
function knownTopics(topics: ReadonlyArray<string>): ReadonlyArray<string> {
    return [
        ...new Set(
            topics.filter((topic) => pushTopicSchema.safeParse(topic).success),
        ),
    ].sort();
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

/** Runs `script`, with a store failure answered `service_unavailable` instead of a 500. */
async function run(
    redis: DeviceRedis,
    script: string,
    args: ReadonlyArray<string>,
): Promise<number> {
    try {
        return countSchema.parse(await redis.eval(script, [], [...args]));
    } catch (error) {
        log.error("Push device store failed", errorAttributes(error));
        throw new ApiError(
            "service_unavailable",
            "the push device store did not answer; try again later",
        );
    }
}

/**
 * `PUT /api/v1/devices/{deviceToken}`: stores the device and moves its token
 * into the sets of its topics, environment and time zone, and out of those
 * it left. Registering again refreshes the token, so it is not dropped as
 * stale. Topics the server does not know are dropped, not refused. Drops a
 * few stale tokens in the same step.
 */
export async function registerDevice(
    input: RegisterDeviceInput,
    context: DeviceContext = deviceContext,
): Promise<void> {
    const redis = redisOf(context);
    const now = context.now().getTime();
    await run(redis, registerScript, [
        input.deviceToken.toLowerCase(),
        String(now),
        input.environment,
        input.locale,
        canonicalTimeZone(input.timeZone),
        input.network,
        knownTopics(input.topics).join(","),
        String(now - deviceStaleAfterMs),
        String(pruneBatchSize),
    ]);
}

/**
 * `DELETE /api/v1/devices/{deviceToken}`: forgets the device. A token the
 * store does not know is already forgotten, so it answers the same.
 */
export async function removeDevice(
    input: RemoveDeviceInput,
    context: DeviceContext = deviceContext,
): Promise<void> {
    await run(redisOf(context), forgetScript, [input.deviceToken.toLowerCase(), ""]);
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
    const forgotten = await run(redisOf(context), forgetScript, [
        token.toLowerCase(),
        String(refusedAt),
    ]);
    return forgotten === 1;
}

/**
 * Drops up to `limit` tokens not refreshed for `deviceStaleAfterMs`, oldest
 * first, and answers how many it dropped.
 */
export async function pruneStaleDevices(
    context: DeviceContext = deviceContext,
    limit = 100,
): Promise<number> {
    const cutoff = context.now().getTime() - deviceStaleAfterMs;
    return run(redisOf(context), pruneScript, [String(cutoff), String(limit)]);
}

// Marks this module server-only: it reads the server's environment.
import "@tanstack/react-start/server-only";
import { Redis } from "@upstash/redis";
import { z } from "@/lib/zod";

// The few Redis commands the push device store needs
// (docs/push.md#the-redis-keys). `src/lib/push/devices.ts` works out which
// keys change; this file only runs the commands, on Upstash, so a test can
// run the same bookkeeping on an in-memory fake.

/** One write in a `transaction`. */
export type DeviceCommand =
    | { op: "hset"; key: string; fields: Readonly<Record<string, string>> }
    | { op: "del"; key: string }
    | { op: "sadd"; key: string; member: string }
    | { op: "srem"; key: string; member: string }
    | { op: "zadd"; key: string; score: number; member: string }
    | { op: "zrem"; key: string; member: string };

export type DeviceRedis = {
    /** Every field of the hash at `key`, or `null` when there is none. */
    hgetall(key: string): Promise<Readonly<Record<string, string>> | null>;
    /** Runs `commands` in order, as one MULTI/EXEC, so no reader sees half. */
    transaction(commands: ReadonlyArray<DeviceCommand>): Promise<void>;
    /** Removes `member` from `set`, in one atomic step, only if `key` is empty. */
    sremIfEmpty(key: string, set: string, member: string): Promise<void>;
    /** The score of `member` in the sorted set `key`, or `null`. */
    zscore(key: string, member: string): Promise<number | null>;
    /** Up to `count` members of the sorted set `key` scored `max` or lower, lowest first. */
    zrangeByScore(key: string, max: number, count: number): Promise<string[]>;
};

const fieldsSchema = z.record(z.string(), z.string());
const membersSchema = z.array(z.string());

/** Lua: `SREM` only while the other set is empty, so a racing `SADD` is never undone. */
const sremIfEmptyScript = `
if redis.call('SCARD', KEYS[1]) == 0 then
    return redis.call('SREM', KEYS[2], ARGV[1])
end
return 0
`;

/**
 * The Upstash database of `UPSTASH_REDIS_REST_URL` and
 * `UPSTASH_REDIS_REST_TOKEN` (or Vercel's `KV_REST_API_URL` and
 * `KV_REST_API_TOKEN`), or `null` when neither pair is set, as on Preview.
 */
export function deviceRedisFromEnv(): DeviceRedis | null {
    const url =
        process.env["UPSTASH_REDIS_REST_URL"] ?? process.env["KV_REST_API_URL"];
    const token =
        process.env["UPSTASH_REDIS_REST_TOKEN"] ?? process.env["KV_REST_API_TOKEN"];
    if (url == null || url === "" || token == null || token === "") {
        return null;
    }
    // Raw strings: Upstash would otherwise read a token of digits and one
    // `e` as a number.
    return upstashDeviceRedis(
        new Redis({ url, token, automaticDeserialization: false }),
    );
}

/** `redis` behind the `DeviceRedis` commands. */
export function upstashDeviceRedis(redis: Redis): DeviceRedis {
    return {
        async hgetall(key) {
            const fields: unknown = await redis.hgetall(key);
            if (fields == null) {
                return null;
            }
            const parsed = fieldsSchema.parse(fields);
            return Object.keys(parsed).length === 0 ? null : parsed;
        },
        async transaction(commands) {
            if (commands.length === 0) {
                return;
            }
            const multi = redis.multi();
            for (const command of commands) {
                switch (command.op) {
                    case "hset":
                        multi.hset(command.key, command.fields);
                        break;
                    case "del":
                        multi.del(command.key);
                        break;
                    case "sadd":
                        multi.sadd(command.key, command.member);
                        break;
                    case "srem":
                        multi.srem(command.key, command.member);
                        break;
                    case "zadd":
                        multi.zadd(command.key, {
                            score: command.score,
                            member: command.member,
                        });
                        break;
                    case "zrem":
                        multi.zrem(command.key, command.member);
                        break;
                }
            }
            await multi.exec();
        },
        async sremIfEmpty(key, set, member) {
            await redis.eval(sremIfEmptyScript, [key, set], [member]);
        },
        async zscore(key, member) {
            const score: unknown = await redis.zscore(key, member);
            if (score == null) {
                return null;
            }
            const parsed = z.coerce.number().safeParse(score);
            return parsed.success ? parsed.data : null;
        },
        async zrangeByScore(key, max, count) {
            // Scores are times in milliseconds, never below 0.
            const members: unknown = await redis.zrange(key, 0, max, {
                byScore: true,
                offset: 0,
                count,
            });
            return membersSchema.parse(members);
        },
    };
}

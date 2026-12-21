// Marks this module server-only: it reads the server's environment.
import "@tanstack/react-start/server-only";
import { Redis } from "@upstash/redis";

// The one Redis command the push device store needs
// (docs/push.md#the-redis-keys): running a script from
// `src/lib/push/device-scripts.ts`. Every read and write happens inside a
// script, in one atomic step. An Upstash `Redis` is one as it is; a test runs
// the same scripts on a Lua VM (`src/test/lua-device-redis.ts`).

export type DeviceRedis = {
    /** Runs `script` with `keys` and `args`; answers its reply. */
    eval(script: string, keys: string[], args: string[]): Promise<unknown>;
};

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
    // Raw replies: the scripts answer integers, and nothing is read back as
    // JSON that is not.
    return new Redis({ url, token, automaticDeserialization: false });
}

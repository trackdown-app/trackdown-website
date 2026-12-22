import { lauxlib, lua, lualib, to_jsstring, to_luastring } from "fengari";
import type { LuaState } from "fengari";
import type { DeviceRedis } from "@/lib/push/device-redis";

/** What one Redis command answers, before it becomes a Lua value. */
type Reply = number | string | null | ReadonlyArray<string>;

/**
 * An in-memory Redis for tests that runs the push store's real Lua scripts
 * on fengari, a Lua VM in JavaScript, with `redis.call` answered from
 * memory: hashes, sets and sorted sets, and Redis's own rules that an empty
 * set or hash no longer exists and a missing value is `false` in Lua. One
 * `eval` runs to its end before the next starts, as on a Redis server.
 */
export class LuaDeviceRedis implements DeviceRedis {
    readonly hashes = new Map<string, Map<string, string>>();
    readonly sets = new Map<string, Set<string>>();
    readonly sortedSets = new Map<string, Map<string, number>>();
    /** The seconds each key was last told to live; nothing expires here. */
    readonly expiries = new Map<string, number>();
    /** How many scripts ran, to check a call took one step. */
    evals = 0;

    eval(script: string, keys: string[], args: string[]): Promise<unknown> {
        this.evals += 1;
        const state = lauxlib.luaL_newstate();
        lualib.luaL_openlibs(state);
        pushStrings(state, keys);
        lua.lua_setglobal(state, to_luastring("KEYS"));
        pushStrings(state, args);
        lua.lua_setglobal(state, to_luastring("ARGV"));
        lua.lua_createtable(state, 0, 1);
        lua.lua_pushjsfunction(state, (called) => this.#call(called));
        lua.lua_setfield(state, -2, to_luastring("call"));
        lua.lua_setglobal(state, to_luastring("redis"));
        if (
            lauxlib.luaL_loadstring(state, to_luastring(script)) !== lua.LUA_OK ||
            lua.lua_pcall(state, 0, 1, 0) !== lua.LUA_OK
        ) {
            const message = lua.lua_tostring(state, -1);
            return Promise.reject(
                new Error(message == null ? "Lua error" : to_jsstring(message)),
            );
        }
        return Promise.resolve(readReply(state, lua.lua_gettop(state)));
    }

    /** The members of the set `key`, sorted; empty when there is none. */
    members(key: string): ReadonlyArray<string> {
        return [...(this.sets.get(key) ?? [])].sort();
    }

    /** The fields of the hash `key`, or `null`. */
    hash(key: string): Readonly<Record<string, string>> | null {
        const hash = this.hashes.get(key);
        return hash == null ? null : Object.fromEntries(hash);
    }

    /** The score of `member` in the sorted set `key`, or `null`. */
    score(key: string, member: string): number | null {
        return this.sortedSets.get(key)?.get(member) ?? null;
    }

    /** Every key that holds anything, sorted. */
    keys(): ReadonlyArray<string> {
        return [
            ...this.hashes.keys(),
            ...this.sets.keys(),
            ...this.sortedSets.keys(),
        ].sort();
    }

    /** `redis.call(...)`: runs the command and pushes its reply. */
    #call(state: LuaState): number {
        const args: Array<string> = [];
        for (let index = 1; index <= lua.lua_gettop(state); index += 1) {
            const value = lua.lua_tostring(state, index);
            args.push(value == null ? "" : to_jsstring(value));
        }
        let reply: Reply;
        try {
            reply = this.#command(args);
        } catch (error) {
            return lauxlib.luaL_error(
                state,
                to_luastring(error instanceof Error ? error.message : "error"),
            );
        }
        if (reply == null) {
            lua.lua_pushboolean(state, false);
        } else if (typeof reply === "number") {
            lua.lua_pushinteger(state, reply);
        } else if (typeof reply === "string") {
            lua.lua_pushstring(state, to_luastring(reply));
        } else {
            pushStrings(state, reply);
        }
        return 1;
    }

    #command([name = "", key = "", ...rest]: ReadonlyArray<string>): Reply {
        switch (name.toUpperCase()) {
            case "HGETALL":
                return [...(this.hashes.get(key) ?? [])].flat();
            case "HGET":
                return this.hashes.get(key)?.get(rest[0] ?? "") ?? null;
            case "HINCRBY": {
                const hash = this.hashes.get(key) ?? new Map<string, string>();
                const field = rest[0] ?? "";
                const value = Number(hash.get(field) ?? 0) + Number(rest[1]);
                hash.set(field, String(value));
                this.hashes.set(key, hash);
                return value;
            }
            case "HDEL": {
                const hash = this.hashes.get(key);
                const removed = rest.filter(
                    (field) => hash?.delete(field) === true,
                ).length;
                if (hash?.size === 0) {
                    this.hashes.delete(key);
                }
                return removed;
            }
            case "SUNION":
                return [
                    ...new Set([key, ...rest].flatMap((set) => this.members(set))),
                ];
            case "EXPIRE":
                this.expiries.set(key, Number(rest[0]));
                return 1;
            case "HSET": {
                const hash = this.hashes.get(key) ?? new Map<string, string>();
                let added = 0;
                for (let index = 0; index + 1 < rest.length; index += 2) {
                    const field = rest[index] ?? "";
                    added += hash.has(field) ? 0 : 1;
                    hash.set(field, rest[index + 1] ?? "");
                }
                this.hashes.set(key, hash);
                return added;
            }
            case "DEL": {
                const existed =
                    this.hashes.delete(key) ||
                    this.sets.delete(key) ||
                    this.sortedSets.delete(key);
                return existed ? 1 : 0;
            }
            case "SADD": {
                const set = this.sets.get(key) ?? new Set<string>();
                const member = rest[0] ?? "";
                const added = set.has(member) ? 0 : 1;
                set.add(member);
                this.sets.set(key, set);
                return added;
            }
            case "SREM": {
                const set = this.sets.get(key);
                const removed = set?.delete(rest[0] ?? "") === true ? 1 : 0;
                if (set?.size === 0) {
                    this.sets.delete(key);
                }
                return removed;
            }
            case "SCARD":
                return this.sets.get(key)?.size ?? 0;
            case "ZADD": {
                const sorted = this.sortedSets.get(key) ?? new Map<string, number>();
                const member = rest[1] ?? "";
                const added = sorted.has(member) ? 0 : 1;
                sorted.set(member, Number(rest[0]));
                this.sortedSets.set(key, sorted);
                return added;
            }
            case "ZREM": {
                const sorted = this.sortedSets.get(key);
                const removed = sorted?.delete(rest[0] ?? "") === true ? 1 : 0;
                if (sorted?.size === 0) {
                    this.sortedSets.delete(key);
                }
                return removed;
            }
            case "ZSCORE": {
                const score = this.sortedSets.get(key)?.get(rest[0] ?? "");
                return score == null ? null : String(score);
            }
            case "ZREVRANGE":
                // Only the way the scripts call it: from 0, to a last index.
                return [...(this.sortedSets.get(key) ?? new Map<string, number>())]
                    .sort(([, a], [, b]) => b - a)
                    .map(([member]) => member)
                    .slice(0, Number(rest[1]) + 1);
            case "ZRANGEBYSCORE": {
                const [min = "-inf", max = "+inf", limit, offset, count] = rest;
                const members = [
                    ...(this.sortedSets.get(key) ?? new Map<string, number>()),
                ]
                    .filter(
                        ([, score]) =>
                            score >= scoreBound(min) && score <= scoreBound(max),
                    )
                    .sort(([, a], [, b]) => a - b)
                    .map(([member]) => member);
                return limit?.toUpperCase() === "LIMIT"
                    ? members.slice(Number(offset), Number(offset) + Number(count))
                    : members;
            }
            default:
                throw new Error(`ERR unknown command '${name}'`);
        }
    }
}

/** A `ZRANGEBYSCORE` bound: a number, `-inf` or `+inf`. */
function scoreBound(value: string): number {
    if (value === "-inf") {
        return -Infinity;
    }
    return value === "+inf" ? Infinity : Number(value);
}

/** Pushes `values` as a Lua array. */
function pushStrings(state: LuaState, values: ReadonlyArray<string>): void {
    lua.lua_createtable(state, values.length, 0);
    values.forEach((value, index) => {
        lua.lua_pushstring(state, to_luastring(value));
        lua.lua_rawseti(state, -2, index + 1);
    });
}

/** The script's reply at `index`, as Upstash would answer it. */
function readReply(state: LuaState, index: number): unknown {
    const type = lua.lua_type(state, index);
    if (type === lua.LUA_TNUMBER) {
        // Redis turns a Lua number into an integer reply.
        return Math.trunc(lua.lua_tonumber(state, index));
    }
    if (type === lua.LUA_TSTRING) {
        const value = lua.lua_tostring(state, index);
        return value == null ? null : to_jsstring(value);
    }
    if (type === lua.LUA_TTABLE) {
        // A list ends at its first nil, as on Redis.
        const list: Array<unknown> = [];
        for (let position = 1; ; position += 1) {
            lua.lua_rawgeti(state, index, position);
            const item = readReply(state, lua.lua_gettop(state));
            lua.lua_settop(state, -2);
            if (item == null) {
                return list;
            }
            list.push(item);
        }
    }
    return null;
}

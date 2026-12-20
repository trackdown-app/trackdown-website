import type { DeviceRedis } from "@/lib/push/device-redis";

/**
 * An in-memory `DeviceRedis` for tests: hashes, sets and one sorted set
 * kind, with Redis's own rule that an empty set or hash no longer exists.
 */
export class FakeDeviceRedis implements DeviceRedis {
    readonly hashes = new Map<string, Map<string, string>>();
    readonly sets = new Map<string, Set<string>>();
    readonly sortedSets = new Map<string, Map<string, number>>();
    /** How many transactions ran, to check a call wrote in one. */
    transactions = 0;

    hgetall(key: string): Promise<Readonly<Record<string, string>> | null> {
        const hash = this.hashes.get(key);
        return Promise.resolve(hash == null ? null : Object.fromEntries(hash));
    }

    transaction(commands: Parameters<DeviceRedis["transaction"]>[0]): Promise<void> {
        this.transactions += 1;
        for (const command of commands) {
            switch (command.op) {
                case "hset": {
                    const hash = this.hashes.get(command.key) ?? new Map();
                    for (const [field, value] of Object.entries(command.fields)) {
                        hash.set(field, value);
                    }
                    this.hashes.set(command.key, hash);
                    break;
                }
                case "del":
                    this.hashes.delete(command.key);
                    this.sets.delete(command.key);
                    this.sortedSets.delete(command.key);
                    break;
                case "sadd": {
                    const set = this.sets.get(command.key) ?? new Set();
                    set.add(command.member);
                    this.sets.set(command.key, set);
                    break;
                }
                case "srem":
                    this.#srem(command.key, command.member);
                    break;
                case "zadd": {
                    const sorted = this.sortedSets.get(command.key) ?? new Map();
                    sorted.set(command.member, command.score);
                    this.sortedSets.set(command.key, sorted);
                    break;
                }
                case "zrem": {
                    const sorted = this.sortedSets.get(command.key);
                    sorted?.delete(command.member);
                    if (sorted?.size === 0) {
                        this.sortedSets.delete(command.key);
                    }
                    break;
                }
            }
        }
        return Promise.resolve();
    }

    sremIfEmpty(key: string, set: string, member: string): Promise<void> {
        if ((this.sets.get(key)?.size ?? 0) === 0) {
            this.#srem(set, member);
        }
        return Promise.resolve();
    }

    zscore(key: string, member: string): Promise<number | null> {
        return Promise.resolve(this.sortedSets.get(key)?.get(member) ?? null);
    }

    zrangeByScore(key: string, max: number, count: number): Promise<string[]> {
        const sorted = [...(this.sortedSets.get(key) ?? new Map<string, number>())]
            .filter(([, score]) => score <= max)
            .sort(([, a], [, b]) => a - b)
            .slice(0, count)
            .map(([member]) => member);
        return Promise.resolve(sorted);
    }

    /** The members of the set `key`, sorted; empty when there is none. */
    members(key: string): ReadonlyArray<string> {
        return [...(this.sets.get(key) ?? [])].sort();
    }

    /** Every key that holds anything, sorted. */
    keys(): ReadonlyArray<string> {
        return [
            ...this.hashes.keys(),
            ...this.sets.keys(),
            ...this.sortedSets.keys(),
        ].sort();
    }

    #srem(key: string, member: string): void {
        const set = this.sets.get(key);
        set?.delete(member);
        if (set?.size === 0) {
            this.sets.delete(key);
        }
    }
}

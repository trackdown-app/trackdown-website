// Marks this module server-only: it talks to Upstash Redis.
import "@tanstack/react-start/server-only";
import { Redis } from "@upstash/redis";
import { devLoginAllowed, redisConfigured } from "@/lib/admin/admin-config";

/** Where admin sessions are kept: string values that expire on their own. */
export interface SessionStore {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, ttlSeconds: number): Promise<void>;
    delete(key: string): Promise<void>;
}

/** Upstash Redis, shared by every Vercel instance. */
class RedisSessionStore implements SessionStore {
    // Values stay strings: the session record is parsed by its own schema.
    readonly #redis = Redis.fromEnv({ automaticDeserialization: false });

    async get(key: string): Promise<string | null> {
        return await this.#redis.get<string>(key);
    }

    async set(key: string, value: string, ttlSeconds: number): Promise<void> {
        await this.#redis.set(key, value, { ex: ttlSeconds });
    }

    async delete(key: string): Promise<void> {
        await this.#redis.del(key);
    }
}

/**
 * One process's memory. Only for the local development sign-in, where one
 * development server answers every request; never on Vercel, whose
 * instances would each hold their own sessions.
 */
export class MemorySessionStore implements SessionStore {
    readonly #entries = new Map<string, { value: string; expiresAt: number }>();
    readonly #now: () => number;

    constructor(now: () => number = Date.now) {
        this.#now = now;
    }

    get(key: string): Promise<string | null> {
        const entry = this.#entries.get(key);
        if (entry == null) return Promise.resolve(null);
        if (entry.expiresAt <= this.#now()) {
            this.#entries.delete(key);
            return Promise.resolve(null);
        }
        return Promise.resolve(entry.value);
    }

    set(key: string, value: string, ttlSeconds: number): Promise<void> {
        this.#entries.set(key, {
            value,
            expiresAt: this.#now() + ttlSeconds * 1000,
        });
        return Promise.resolve();
    }

    delete(key: string): Promise<void> {
        this.#entries.delete(key);
        return Promise.resolve();
    }
}

let devStore: MemorySessionStore | null = null;

/**
 * The store for this request: Redis when it is configured, memory for the
 * local development sign-in, else `null` and the admin area is off.
 */
export function sessionStore(): SessionStore | null {
    if (redisConfigured()) return new RedisSessionStore();
    if (devLoginAllowed()) {
        devStore ??= new MemorySessionStore();
        return devStore;
    }
    return null;
}

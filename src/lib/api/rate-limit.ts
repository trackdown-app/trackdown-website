import { RateLimiter } from "@tanstack/pacer";

/**
 * A rate limit per key (an IP): at most `limit` hits in each fixed window of
 * `windowMs` (docs/api.md#rate-limit). Each key gets its own TanStack Pacer
 * `RateLimiter`, which only limits one thing; this keeps one per key.
 *
 * It lives in the memory of one server instance, so on Vercel each warm
 * instance counts on its own: it slows a scraper down and makes it visible,
 * it is not an exact global count.
 */
export type RateLimitOptions = {
    limit: number;
    windowMs: number;
    /** Hard cap on distinct keys held in memory at once. Defaults to 10,000. */
    maxKeys?: number;
};

export type RateLimitResult =
    | { allowed: true }
    | {
          allowed: false;
          /** Seconds until the key's window ends and it may try again. */
          retryAfterSeconds: number;
          /** Whether this is the window's first refused hit, to log it once. */
          firstRefusal: boolean;
      };

type KeyLimit = {
    limiter: RateLimiter<() => void>;
    /** The start of the last window a refusal was reported in. */
    refusedWindow: number | null;
};

/** Default hard cap on keys held in memory at once. */
const defaultMaxKeys = 10_000;
/** Minimum ms between full-map sweeps when a sweep found nothing expired. */
const emptySweepCooldownMs = 1_000;

export class RateLimit {
    readonly limit: number;
    readonly windowMs: number;
    readonly #maxKeys: number;
    readonly #keys = new Map<string, KeyLimit>();
    #lastEmptySweepAt = -Infinity;

    constructor({ limit, windowMs, maxKeys = defaultMaxKeys }: RateLimitOptions) {
        this.limit = limit;
        this.windowMs = windowMs;
        this.#maxKeys = Math.max(1, maxKeys);
    }

    /** Counts one hit for `key` and says whether it is allowed. */
    hit(key: string): RateLimitResult {
        const keyLimit = this.#keyLimit(key);
        const { limiter } = keyLimit;
        if (limiter.maybeExecute()) {
            return { allowed: true };
        }
        const windowStart = limiter.store.state.executionTimes[0] ?? 0;
        const firstRefusal = keyLimit.refusedWindow !== windowStart;
        keyLimit.refusedWindow = windowStart;
        return {
            allowed: false,
            retryAfterSeconds: Math.max(
                1,
                Math.ceil(limiter.getMsUntilNextWindow() / 1000),
            ),
            firstRefusal,
        };
    }

    #keyLimit(key: string): KeyLimit {
        const existing = this.#keys.get(key);
        if (existing != null) {
            return existing;
        }
        if (this.#keys.size >= this.#maxKeys) {
            const now = Date.now();
            if (now - this.#lastEmptySweepAt >= emptySweepCooldownMs) {
                const before = this.#keys.size;
                this.#sweep();
                if (this.#keys.size === before) {
                    this.#lastEmptySweepAt = now;
                }
            }
            if (this.#keys.size >= this.#maxKeys) {
                const oldest = this.#keys.keys().next();
                if (oldest.done !== true) {
                    this.#keys.get(oldest.value)?.limiter.reset();
                    this.#keys.delete(oldest.value);
                }
            }
        }
        const created: KeyLimit = {
            limiter: new RateLimiter(() => {}, {
                limit: this.limit,
                window: this.windowMs,
                windowType: "fixed",
            }),
            refusedWindow: null,
        };
        this.#keys.set(key, created);
        return created;
    }

    /** Drops every key whose window has ended, so the map cannot grow without end. */
    #sweep(): void {
        for (const [key, { limiter }] of this.#keys) {
            if (limiter.getRemainingInWindow() === this.limit) {
                limiter.reset();
                this.#keys.delete(key);
            }
        }
    }
}

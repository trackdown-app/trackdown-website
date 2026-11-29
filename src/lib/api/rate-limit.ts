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

/** Default hard cap on distinct keys held in memory at once. */
const defaultMaxKeys = 10_000;
/** Shared bucket for new keys when the table is full of active windows. */
const overflowKey = "__overflow__";
/** Minimum ms between full-map sweeps when a sweep found nothing expired. */
const emptySweepCooldownMs = 1_000;

export class RateLimit {
    readonly limit: number;
    readonly windowMs: number;
    readonly #maxKeys: number;
    readonly #keys = new Map<string, KeyLimit>();
    #overflow: KeyLimit | null = null;
    #lastEmptySweepAt = -Infinity;

    constructor({ limit, windowMs, maxKeys = defaultMaxKeys }: RateLimitOptions) {
        this.limit = limit;
        this.windowMs = windowMs;
        this.#maxKeys = Math.max(1, maxKeys);
    }

    /** Reports whether `key` currently has remaining capacity without consuming a hit. */
    canHit(key: string): boolean {
        const existing = this.#keys.get(key);
        if (existing != null) {
            return existing.limiter.getRemainingInWindow() > 0;
        }
        if (this.#keys.size < this.#maxKeys) {
            return true;
        }
        return (
            this.#overflow == null ||
            this.#overflow.limiter.getRemainingInWindow() > 0
        );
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

    #createKeyLimit(): KeyLimit {
        return {
            limiter: new RateLimiter(() => {}, {
                limit: this.limit,
                window: this.windowMs,
                windowType: "fixed",
            }),
            refusedWindow: null,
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
            // Keep active windows intact so an IP flood cannot evict and reset
            // existing offenders; route overflow keys into a shared bucket.
            if (this.#keys.size >= this.#maxKeys) {
                this.#overflow ??= this.#createKeyLimit();
                return this.#overflow;
            }
        }
        const created = this.#createKeyLimit();
        this.#keys.set(key === overflowKey ? `key:${key}` : key, created);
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
        if (
            this.#overflow != null &&
            this.#overflow.limiter.getRemainingInWindow() === this.limit
        ) {
            this.#overflow.limiter.reset();
            this.#overflow = null;
        }
    }
}

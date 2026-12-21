// Marks this module server-only: it guards requests on the server.
import "@tanstack/react-start/server-only";
import { ApiError } from "@/lib/api/api-error";
import { RateLimit } from "@/lib/api/rate-limit";
import { createLogger } from "@/lib/logging/logger";

// The API's abuse protection (docs/api.md#abuse-protection): browsers may only
// call it from the site's own origin, and operations are rate limited per IP,
// so scraping the trips or exhausting Upstash Redis is slow and shows up in
// structured server logs.

/** A guess or a reveal: 60 a minute per IP, ten games' worth. */
export const gameRateLimit = new RateLimit({ limit: 60, windowMs: 60_000 });

/**
 * Reveal answers up to six full unredacted trips per call, so it also carries
 * a tighter per-IP budget (15 a minute) besides the shared game limit.
 */
export const revealRateLimit = new RateLimit({ limit: 15, windowMs: 60_000 });

/** App Attest challenge issuance and enrollment: 20 a minute per IP. */
export const attestRateLimit = new RateLimit({ limit: 20, windowMs: 60_000 });

/**
 * Push device registration and removal: 30 a minute per IP. An app
 * registers on launch and when its topics change, so this is generous for
 * one device and slow for anyone filling the store.
 */
export const deviceRateLimit = new RateLimit({ limit: 30, windowMs: 60_000 });

/**
 * Read operations and fallback REST routes: 120 a minute per IP, applied
 * before App Attest so unauthenticated callers cannot flood Redis lookups.
 */
export const apiReadRateLimit = new RateLimit({ limit: 120, windowMs: 60_000 });

const log = createLogger("api");

/**
 * The IP the request came from. Vercel sets `x-real-ip` and overwrites
 * `x-forwarded-for` itself, so a client cannot pick its own; elsewhere
 * (locally, in a test) every request without them shares `unknown`.
 */
export function clientIp(request: Request): string {
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp != null && realIp !== "") {
        return realIp;
    }
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded != null && forwarded !== "") {
        return forwarded;
    }
    return "unknown";
}

/**
 * `cross_origin` for a browser call from another origin (or scheme), else
 * `null`. Checks both `Sec-Fetch-Site` and `Origin`: a browser sends them on
 * cross-origin calls; a call without either is a same-origin page load or not
 * a browser at all, such as the iOS app.
 */
export function crossOriginError(request: Request): ApiError | null {
    const url = new URL(request.url);
    const fetchSite = request.headers.get("Sec-Fetch-Site");
    if (fetchSite === "cross-site" || fetchSite === "same-site") {
        log.warn("API cross-origin refused", {
            "trackdown.refusal_reason": "cross_origin",
        });
        return new ApiError(
            "cross_origin",
            `${url.pathname} only answers browsers on its own origin`,
        );
    }
    const origin = request.headers.get("Origin");
    if (origin == null) {
        return null;
    }
    if (originOf(origin) === url.origin) {
        return null;
    }
    log.warn("API cross-origin refused", {
        "trackdown.refusal_reason": "cross_origin",
    });
    return new ApiError(
        "cross_origin",
        `${url.pathname} only answers browsers on its own origin`,
    );
}

/** The scheme + host + port of an `Origin` header, or `null` if invalid or `"null"`. */
function originOf(origin: string): string | null {
    try {
        const parsed = new URL(origin).origin;
        return parsed === "null" ? null : parsed;
    } catch {
        return null;
    }
}

export type RateLimitRefusal = { error: ApiError; retryAfterSeconds: number };

/**
 * Counts one hit of `request`'s IP against `limit`: `null` while it is within
 * the limit, else the `rate_limited` error and how long until it may try
 * again. The window's first refused hit is logged, so a scraper shows up once
 * a minute instead of flooding the logs.
 */
export function rateLimitRefusal(
    request: Request,
    limit: RateLimit = gameRateLimit,
): RateLimitRefusal | null {
    const ip = clientIp(request);
    const result = limit.hit(ip);
    if (result.allowed) {
        return null;
    }
    if (result.firstRefusal) {
        log.warn("API rate limit exceeded", {
            "trackdown.refusal_reason": "rate_limited",
        });
    }
    return {
        error: new ApiError(
            "rate_limited",
            `more than ${limit.limit} calls in ${limit.windowMs / 1000} seconds; try again in ${result.retryAfterSeconds} seconds`,
        ),
        retryAfterSeconds: result.retryAfterSeconds,
    };
}

/**
 * Whether `request` targets a direct TanStack Start server-function HTTP
 * endpoint (`/_serverFn/...`), as opposed to an SSR page navigation whose
 * loaders invoke server functions in-process.
 */
export function isServerFnRequest(request: Request): boolean {
    const pathname = new URL(request.url).pathname.replace(
        /^\/(?:en|de|fr)(?=\/|$)/,
        "",
    );
    return pathname.startsWith("/_serverFn/");
}

/**
 * Checks one or more rate limits atomically: if any limit is already
 * exhausted for this IP, refuses via that limit without charging the others.
 */
export function firstRateLimitRefusal(
    request: Request,
    limits: readonly RateLimit[],
): RateLimitRefusal | null {
    const ip = clientIp(request);
    for (const limit of limits) {
        if (!limit.canHit(ip)) {
            const refusal = rateLimitRefusal(request, limit);
            if (refusal != null) {
                return refusal;
            }
        }
    }
    for (const limit of limits) {
        const refusal = rateLimitRefusal(request, limit);
        if (refusal != null) {
            return refusal;
        }
    }
    return null;
}

export type BoundedBodyResult =
    | { ok: true; bytes: Uint8Array }
    | { ok: false; reason: "too_large" | "read_error" };

/**
 * Reads `request`'s body into a byte array up to `maxBytes`. Aborts early if
 * `Content-Length` or the streamed bytes exceed `maxBytes`, and returns a
 * typed failure on stream read errors so callers can answer 400 cleanly.
 */
export async function readBoundedBody(
    request: Request,
    maxBytes: number,
): Promise<BoundedBodyResult> {
    const declared = request.headers.get("Content-Length");
    if (declared != null && /^\d+$/.test(declared.trim())) {
        if (Number(declared.trim()) > maxBytes) {
            if (request.body != null) {
                void request.body.cancel().catch(() => {});
            }
            return { ok: false, reason: "too_large" };
        }
    }
    if (request.body == null) {
        return { ok: true, bytes: new Uint8Array(0) };
    }
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            total += value.byteLength;
            if (total > maxBytes) {
                // Do not await cancel(): on a tee'd `request.clone()` stream,
                // cancel() waits until the other branch is also read or canceled.
                void reader.cancel().catch(() => {});
                return { ok: false, reason: "too_large" };
            }
            chunks.push(value);
        }
    } catch {
        return { ok: false, reason: "read_error" };
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return { ok: true, bytes };
}

/**
 * Both guards for a server function's request, which the web calls on its
 * own origin: throws the first error, so it reaches the web's mutation as a
 * thrown error, like a service's.
 */
export function guardGameRequest(
    request: Request,
    limits: readonly RateLimit[] = [gameRateLimit],
): void {
    const crossOrigin = crossOriginError(request);
    if (crossOrigin != null) {
        throw crossOrigin;
    }
    const refusal = firstRateLimitRefusal(request, limits);
    if (refusal != null) {
        throw refusal.error;
    }
}

// Marks this module server-only: it answers REST requests on the server.
import "@tanstack/react-start/server-only";
import { z } from "@/lib/zod";
import { ApiError } from "@/lib/api/api-error";
import { unknownClientError } from "@/lib/api/client-identification";
import { appAttestEnabled, appAttestError } from "@/lib/api/app-attest";
import type { RateLimit } from "@/lib/api/rate-limit";
import {
    apiReadRateLimit,
    crossOriginError,
    firstRateLimitRefusal,
    gameRateLimit,
    readBoundedBody,
} from "@/lib/api/request-guard";
import { trace } from "@opentelemetry/api";
import { errorAttributes, operationAttributes } from "@/lib/logging/attributes";
import { createLogger } from "@/lib/logging/logger";
import { annotateRequest } from "@/lib/logging/request-metadata";

/** Maximum JSON body size accepted by a REST POST operation (32 KiB). */
const maxRestPostBytes = 32_768;

/**
 * What a REST route's method handler gets from Start, as far as it reads it:
 * the request and the route's path parameters (`$network`).
 */
export type RestContext = {
    request: Request;
    params: Readonly<Record<string, string>>;
};

export type RestHandler = (context: RestContext) => Promise<Response>;

/**
 * How long an answer may be kept (docs/api.md#caching):
 * - `none`: never; every error and every answer that changes between deploys.
 * - `deploy`: an answer that only changes with a deploy. Public routes
 *   (`openapi.json`) may be kept by Vercel's CDN for a year; client-keyed
 *   routes (`stations`) use private client caching only so the CDN never
 *   bypasses `Trackdown-Client-Key` or `Origin` checks.
 * - `{ maxAge }`: an answer that holds for `maxAge` more seconds, such as
 *   today's puzzle until the next one starts; `0` or less is never kept.
 */
export type RestCache = "none" | "deploy" | { maxAge: number };

function cacheHeaders(cache: RestCache): Record<string, string> {
    if (cache === "deploy") {
        return {
            "Cache-Control": "public, max-age=86400",
            "Vercel-CDN-Cache-Control": "public, max-age=31536000",
        };
    }
    if (cache === "none" || cache.maxAge <= 0) {
        return { "Cache-Control": "no-store" };
    }
    const maxAge = Math.floor(cache.maxAge);
    return {
        "Cache-Control": `public, max-age=${maxAge}`,
        "Vercel-CDN-Cache-Control": `public, max-age=${maxAge}`,
    };
}

/**
 * Keeps client-gated responses out of shared CDN caches while allowing the
 * client (such as the iOS app's URLCache) to keep cacheable responses when
 * App Attest is off.
 */
function applyClientCachePolicy(response: Response): void {
    if (appAttestEnabled()) {
        response.headers.set("Cache-Control", "no-store");
        response.headers.set("Vercel-CDN-Cache-Control", "no-store");
        return;
    }
    const control = response.headers.get("Cache-Control");
    if (control?.startsWith("public,") === true) {
        response.headers.set(
            "Cache-Control",
            control.replace(/^public,/, "private,"),
        );
    }
    response.headers.delete("Vercel-CDN-Cache-Control");
}

/** `body` as JSON, with `status` and the headers of `cache`. */
export function jsonResponse(
    body: unknown,
    status = 200,
    cache: RestCache = "none",
): Response {
    return Response.json(body, {
        status,
        // Keeps every API answer out of search results, even one a crawler
        // reached despite `robots.txt` (docs/seo.md#robotstxt).
        headers: { ...cacheHeaders(cache), "X-Robots-Tag": "noindex" },
    });
}

/** `204 No Content`: done, nothing to answer, never kept. */
export function noContentResponse(): Response {
    return new Response(null, {
        status: 204,
        headers: { ...cacheHeaders("none"), "X-Robots-Tag": "noindex" },
    });
}

/** `error` in the API's error format, with its status. */
export function errorResponse(error: ApiError): Response {
    trace.getActiveSpan()?.setAttributes(errorAttributes(error));
    annotateRequest(errorAttributes(error));
    return jsonResponse(error.toBody(), error.status);
}

/**
 * A `GET` handler for one operation: reads the input from the query string
 * and the path parameters (which win over a query field of the same name),
 * checks it against `input`, answers with what `run` returns as JSON, and
 * turns every error into the API's error format (docs/api.md#errors). A
 * successful answer carries the headers of `cache`, which may be worked out
 * from the answer itself; an error is never kept.
 */
export function restGet<S extends z.ZodType, O>(
    input: S,
    run: (input: z.output<S>) => Promise<O>,
    cache: RestCache | ((output: O) => RestCache) = "none",
): RestHandler {
    return ({ request, params }) => {
        const query = Object.fromEntries(new URL(request.url).searchParams);
        return answer(input, { ...query, ...params }, run, (output) =>
            jsonResponse(
                output,
                200,
                typeof cache === "function" ? cache(output) : cache,
            ),
        );
    };
}

/**
 * The request's JSON body as an object, or the `invalid_input` answer for an
 * oversized body or one that is not a JSON object.
 */
async function jsonObjectBody(
    request: Request,
): Promise<{ ok: true; body: object } | { ok: false; response: Response }> {
    const raw = await readBoundedBody(request, maxRestPostBytes);
    if (!raw.ok) {
        return {
            ok: false,
            response: errorResponse(
                new ApiError(
                    "invalid_input",
                    raw.reason === "too_large"
                        ? "the request body is too large"
                        : "the request body could not be read",
                ),
            ),
        };
    }
    let body: unknown;
    try {
        body = JSON.parse(new TextDecoder().decode(raw.bytes));
    } catch {
        return {
            ok: false,
            response: errorResponse(
                new ApiError("invalid_input", "the request body is not JSON"),
            ),
        };
    }
    if (typeof body !== "object" || body == null || Array.isArray(body)) {
        return {
            ok: false,
            response: errorResponse(
                new ApiError(
                    "invalid_input",
                    "the request body is not a JSON object",
                ),
            ),
        };
    }
    return { ok: true, body };
}

/**
 * A `POST` handler for one operation: reads the input from the JSON body and
 * the path parameters (which win over a body field of the same name), and
 * answers like `restGet`, never kept. Oversized bodies or bodies that are not
 * a JSON object answer `invalid_input`.
 */
export function restPost<S extends z.ZodType, O>(
    input: S,
    run: (input: z.output<S>) => Promise<O>,
): RestHandler {
    return async ({ request, params }) => {
        const read = await jsonObjectBody(request);
        if (!read.ok) {
            return read.response;
        }
        return answer(input, { ...read.body, ...params }, run, (output) =>
            jsonResponse(output),
        );
    };
}

/**
 * A `PUT` handler for one operation: reads the input as `restPost` does and
 * answers `204 No Content` once `run` is done, never kept.
 */
export function restPut<S extends z.ZodType>(
    input: S,
    run: (input: z.output<S>) => Promise<void>,
): RestHandler {
    return async ({ request, params }) => {
        const read = await jsonObjectBody(request);
        if (!read.ok) {
            return read.response;
        }
        return answer(input, { ...read.body, ...params }, run, () =>
            noContentResponse(),
        );
    };
}

/**
 * A `DELETE` handler for one operation: reads the input from the path
 * parameters only and answers `204 No Content` once `run` is done.
 */
export function restDelete<S extends z.ZodType>(
    input: S,
    run: (input: z.output<S>) => Promise<void>,
): RestHandler {
    return ({ params }) =>
        answer(input, { ...params }, run, () => noContentResponse());
}

/** `fields` checked against `input`, then `run`'s answer through `respond`, as `restGet` describes. */
async function answer<S extends z.ZodType, O>(
    input: S,
    fields: Record<string, unknown>,
    run: (input: z.output<S>) => Promise<O>,
    respond: (output: O) => Response,
): Promise<Response> {
    const parsed = input.safeParse(fields);
    if (!parsed.success) {
        return errorResponse(
            new ApiError("invalid_input", z.prettifyError(parsed.error)),
        );
    }
    trace.getActiveSpan()?.setAttributes(operationAttributes(parsed.data));
    annotateRequest(operationAttributes(parsed.data));
    let output: O;
    try {
        output = await run(parsed.data);
    } catch (error) {
        return errorResponse(toApiError(error));
    }
    // Today's puzzle and default-network operations learn this metadata
    // from the service. The helper reads no other fields from the output.
    trace.getActiveSpan()?.setAttributes(operationAttributes(output));
    annotateRequest(operationAttributes(output));
    return respond(output);
}

/**
 * `handler` behind one or more rate limits per IP (docs/api.md#rate-limit):
 * past any limit, `rate_limited` (429) with `Retry-After`, and `handler`
 * never runs.
 */
export function rateLimited(
    handler: RestHandler,
    limits: readonly RateLimit[] = [gameRateLimit],
): RestHandler {
    return (context) => {
        const refusal = firstRateLimitRefusal(context.request, limits);
        if (refusal == null) {
            return handler(context);
        }
        const response = errorResponse(refusal.error);
        response.headers.set("Retry-After", String(refusal.retryAfterSeconds));
        return Promise.resolve(response);
    };
}

/**
 * Who may call a route (docs/api.md#client-identification):
 * - `client`: only a call that names an accepted client key and its app
 *   version, such as the iOS app's.
 * - `anyone`: any call, such as the OpenAPI document's.
 */
export type RestAccess = "client" | "anyone";

export type GuardOptions = {
    access?: RestAccess;
    /** Rate limits applied before App Attest (defaults to `apiReadRateLimit` for client routes). */
    limits?: readonly RateLimit[];
};

/**
 * `handler` behind the guards every REST call passes first, in order:
 * 1. `cross_origin` (403) for cross-origin browser calls, without CORS headers.
 * 2. `unknown_client` (401) for missing/unaccepted client key or app version
 *    (before rate limiting, so refused calls never spend an IP's quota).
 * 3. `rate_limited` (429) per IP before App Attest runs, protecting Upstash
 *    Redis from unrate-limited lookup floods.
 * 4. App Attest assertion check when enabled (`unknown_client` when enforced).
 */
export function guarded(
    handler: RestHandler,
    accessOrOptions: RestAccess | GuardOptions = "client",
): RestHandler {
    const options: GuardOptions =
        typeof accessOrOptions === "string"
            ? { access: accessOrOptions }
            : accessOrOptions;
    const access = options.access ?? "client";
    const limits = options.limits ?? (access === "client" ? [apiReadRateLimit] : []);

    return async (context) => {
        const preError =
            crossOriginError(context.request) ??
            (access === "client" ? unknownClientError(context.request) : null);
        if (preError != null) {
            const response = errorResponse(preError);
            if (access === "client") {
                applyClientCachePolicy(response);
            }
            return response;
        }
        if (limits.length > 0) {
            const refusal = firstRateLimitRefusal(context.request, limits);
            if (refusal != null) {
                const response = errorResponse(refusal.error);
                response.headers.set(
                    "Retry-After",
                    String(refusal.retryAfterSeconds),
                );
                if (access === "client") {
                    applyClientCachePolicy(response);
                }
                return response;
            }
        }
        const attestError =
            access === "client" ? await appAttestError(context.request) : null;
        const response =
            attestError == null
                ? await handler(context)
                : errorResponse(attestError);
        if (access === "client") {
            applyClientCachePolicy(response);
        }
        return response;
    };
}

/** The methods a REST route may have handlers for, besides `ANY`. */
const restMethods = ["GET", "POST", "PUT", "DELETE"] as const;

type RestMethod = (typeof restMethods)[number];

/** The 405 answer of a route whose methods are `allow`. */
function methodNotAllowed(allow: string): RestHandler {
    return ({ request }) => {
        const response = errorResponse(
            new ApiError(
                "method_not_allowed",
                `${request.method} is not allowed here; use ${allow}`,
            ),
        );
        response.headers.set("Allow", allow);
        return Promise.resolve(response);
    };
}

/**
 * A REST route's `handlers`, each behind `guarded` with `access` (the
 * client's by default), and every other method answered 405 in the API's
 * error format instead of falling through to the site's pages. The 405 is
 * guarded too, so a preflight from another origin is `cross_origin`.
 */
export function restHandlers(
    handlers: { GET: RestHandler },
    accessOrOptions?: RestAccess | GuardOptions,
): { GET: RestHandler; ANY: RestHandler };
export function restHandlers(
    handlers: { POST: RestHandler },
    accessOrOptions?: RestAccess | GuardOptions,
): { POST: RestHandler; ANY: RestHandler };
export function restHandlers(
    handlers: { PUT: RestHandler; DELETE: RestHandler },
    accessOrOptions?: RestAccess | GuardOptions,
): { PUT: RestHandler; DELETE: RestHandler; ANY: RestHandler };
export function restHandlers(
    handlers: Partial<Record<RestMethod, RestHandler>>,
    accessOrOptions: RestAccess | GuardOptions = "client",
): Partial<Record<RestMethod, RestHandler>> & { ANY: RestHandler } {
    const allow = Object.keys(handlers).join(", ");
    const access =
        typeof accessOrOptions === "string"
            ? accessOrOptions
            : (accessOrOptions.access ?? "client");
    const guardedHandlers: Partial<Record<RestMethod, RestHandler>> = {};
    for (const method of restMethods) {
        const handler = handlers[method];
        if (handler != null) {
            guardedHandlers[method] = guarded(handler, accessOrOptions);
        }
    }
    return {
        ...guardedHandlers,
        ANY: guarded(methodNotAllowed(allow), access),
    };
}

/**
 * An `ApiError` as it is; any other error logged and answered as
 * `internal_error`, so its message (a file path, a schema issue) never
 * reaches a client.
 */
export function toApiError(error: unknown): ApiError {
    if (error instanceof ApiError) {
        return error;
    }
    createLogger("api").error("API operation failed", errorAttributes(error));
    return new ApiError("internal_error", "Something went wrong on the server");
}

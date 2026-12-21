// Marks this module server-only: it answers the admin API.
import "@tanstack/react-start/server-only";
import { adminPrincipal } from "@/lib/admin/admin-auth";
import type { AdminPrincipal } from "@/lib/admin/admin-auth";
import { defaultAdminDeps } from "@/lib/admin/admin-sign-in";
import type { AdminDeps } from "@/lib/admin/admin-sign-in";
import { ApiError } from "@/lib/api/api-error";
import { RateLimit } from "@/lib/api/rate-limit";
import {
    clientIp,
    crossOriginError,
    firstRateLimitRefusal,
} from "@/lib/api/request-guard";
import { errorResponse, jsonResponse } from "@/lib/api/rest";
import type { RestContext } from "@/lib/api/rest";
import { createLogger } from "@/lib/logging/logger";

// The admin API under `/api/admin/*` (docs/admin.md#the-admin-api). It
// answers in the public API's error format, but it is not part of the public
// API: `openapi.json` leaves it out, and it takes no client key.

/** 120 calls a minute per IP. */
export const adminApiRateLimit = new RateLimit({ limit: 120, windowMs: 60_000 });

/** One logged refusal a minute per IP. */
const adminRefusalLogLimit = new RateLimit({ limit: 1, windowMs: 60_000 });

/** What an admin operation gets: the request, its path parameters and who sent it. */
export type AdminApiContext = RestContext & { admin: AdminPrincipal };

export type AdminApiHandler = (context: AdminApiContext) => Promise<Response>;

const log = createLogger("admin");

/**
 * `handler` behind the admin API's guards, in order:
 * 1. `cross_origin` (403) for a browser call from another origin.
 * 2. `not_found` (404) while the admin area is off (no Redis, as on Preview).
 * 3. `rate_limited` (429) past 120 calls a minute per IP.
 * 4. `unknown_client` (401) without a signed-in, still-allowed session or
 *    `Authorization: Bearer $TRACKDOWN_ADMIN_TOKEN`.
 */
export function adminGuarded(
    handler: AdminApiHandler,
    deps: () => AdminDeps = defaultAdminDeps,
): (context: RestContext) => Promise<Response> {
    return async (context) => {
        const crossOrigin = crossOriginError(context.request);
        if (crossOrigin != null) return errorResponse(crossOrigin);
        const { store } = deps();
        if (store == null) {
            return errorResponse(
                new ApiError("not_found", "the admin API is not enabled here"),
            );
        }
        const refusal = firstRateLimitRefusal(context.request, [adminApiRateLimit]);
        if (refusal != null) {
            const response = errorResponse(refusal.error);
            response.headers.set("Retry-After", String(refusal.retryAfterSeconds));
            return response;
        }
        let admin: AdminPrincipal | null;
        try {
            admin = await adminPrincipal(store, context.request);
        } catch {
            log.error("Admin request failed");
            return errorResponse(
                new ApiError("internal_error", "Something went wrong on the server"),
            );
        }
        if (admin == null) {
            // Logged once a minute per IP, so a scanner shows up without
            // flooding the logs.
            if (adminRefusalLogLimit.hit(clientIp(context.request)).allowed) {
                log.warn("Admin request refused", {
                    "trackdown.refusal_reason": "admin_unauthenticated",
                });
            }
            const response = errorResponse(
                new ApiError(
                    "unknown_client",
                    "sign in at /admin or send Authorization: Bearer with the admin token",
                ),
            );
            response.headers.set(
                "WWW-Authenticate",
                'Bearer realm="trackdown-admin"',
            );
            return response;
        }
        return handler({ ...context, admin });
    };
}

/** The 405 answer of an admin route whose methods are `allow`. */
export function adminMethodNotAllowed(allow: string): AdminApiHandler {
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

/** `GET /api/admin/session`: who the admin API takes the caller for. */
export function adminSessionHandler({ admin }: AdminApiContext): Promise<Response> {
    return Promise.resolve(
        jsonResponse({
            admin:
                admin.kind === "token"
                    ? { kind: "token" }
                    : {
                          kind: "session",
                          githubId: admin.user.githubId,
                          login: admin.user.login,
                          dev: admin.user.dev,
                      },
        }),
    );
}

/** `/api/admin/session`'s handlers: `GET`, and 405 for any other method. */
export const adminSessionHandlers = {
    GET: adminGuarded(adminSessionHandler),
    ANY: adminGuarded(adminMethodNotAllowed("GET")),
};

/** Any other path under `/api/admin/`: `not_found`, once the caller is an admin. */
export const adminUnknownHandlers = {
    ANY: adminGuarded(({ request }) =>
        Promise.resolve(
            errorResponse(
                new ApiError(
                    "not_found",
                    `there is no admin operation at ${new URL(request.url).pathname}`,
                ),
            ),
        ),
    ),
};

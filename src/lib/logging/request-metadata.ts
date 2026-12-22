import { z } from "@/lib/zod";
import { AsyncLocalStorage } from "node:async_hooks";
import { networkIdSchema } from "@/lib/data/networks";
import { operationAttributes, routeSchema } from "@/lib/logging/attributes";
import type { TelemetryAttributes } from "@/lib/logging/attributes";

/** Safe metadata learned by REST handlers and SSR loaders in this request only. */
export const requestLogContext = new AsyncLocalStorage<TelemetryAttributes>();

export function annotateRequest(attributes: TelemetryAttributes): void {
    const current = requestLogContext.getStore();
    if (current != null) Object.assign(current, attributes);
}

/** The admin API's paths without a parameter, which are their own template. */
const adminApiRoutes: ReadonlySet<string> = new Set([
    "/api/admin/session",
    "/api/admin/notifications",
    "/api/admin/notifications/test",
]);

/** Match only known routes; never keep the original URL or query string. */
export function requestAttributes(request: Request): TelemetryAttributes {
    const path =
        new URL(request.url).pathname.replace(/^\/(?:en|de|fr)(?=\/|$)/, "") || "/";
    const api =
        /^\/api\/v1\/([^/]+)\/(stations|puzzles)(?:\/(today|[1-9][0-9]*))?(?:\/(guesses|reveal))?$/.exec(
            path,
        );
    // A network's pages (docs/network-picker.md#routes). Only a network the
    // game has counts; any other first segment stays unknown below.
    const page = /^\/([^/]+)(?:\/(archief)(?:\/([1-9][0-9]*))?)?$/.exec(path);
    const pageNetwork = networkIdSchema.safeParse(page?.[1]);
    let route = path;
    if (api != null) {
        const tail = api[3];
        route = `/api/v1/{network}/${api[2]}${tail == null ? "" : tail === "today" ? "/today" : "/{number}"}${api[4] == null ? "" : `/${api[4]}`}`;
    } else if (page != null && pageNetwork.success) {
        route = `/{network}${page[2] == null ? "" : "/archief"}${page[3] == null ? "" : "/{number}"}`;
    } else if (/^\/api\/v1\/devices\/[^/]+$/.test(path)) {
        // The token is never kept: it addresses one device.
        route = "/api/v1/devices/{deviceToken}";
    } else if (/^\/api\/internal\/notifications\/[^/]+\/send$/.test(path)) {
        route = "/api/internal/notifications/{id}/send";
    } else if (path.startsWith("/_serverFn/")) {
        route = "/_serverFn/{id}";
    } else if (path === "/admin/") {
        route = "/admin";
    } else if (path.startsWith("/api/admin/") && !adminApiRoutes.has(path)) {
        // The admin API (docs/admin.md#the-admin-api): one template for
        // every other operation, so no path segment reaches a log.
        route = /^\/api\/admin\/notifications\/[^/]+$/.test(path)
            ? "/api/admin/notifications/{id}"
            : "/api/admin/{operation}";
    }
    const known = routeSchema.safeParse(route);
    const method = z
        .enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
        .safeParse(request.method);
    return {
        "http.request.method": method.success ? method.data : "OTHER",
        "http.route": known.success ? known.data : "unknown",
        "request.kind": path.startsWith("/api/")
            ? "api"
            : route === "/_serverFn/{id}"
              ? "server-function"
              : known.success
                ? "page"
                : "unknown",
        ...operationAttributes(
            api == null
                ? {
                      network: pageNetwork.success ? pageNetwork.data : undefined,
                      number: page?.[3],
                  }
                : { network: api[1], number: api[3] },
        ),
    };
}

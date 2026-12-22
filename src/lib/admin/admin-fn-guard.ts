import { createMiddleware } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { adminApiRateLimit } from "@/lib/admin/admin-api";
import { requireAdminUser } from "@/lib/admin/admin-status";
import { sessionStore } from "@/lib/admin/session-store";
import { guardGameRequest, isServerFnRequest } from "@/lib/api/request-guard";

/**
 * Lets only a signed-in, still-allowed admin call a server function, and
 * gives its handler who that is (docs/admin.md#the-admin-pages-server-functions).
 * It runs before `.validator()`, and the session is checked on every call,
 * from a page's loader as well: hiding a page protects nothing.
 */
export const adminGuardMiddleware = createMiddleware({
    type: "function",
}).server(async ({ next }) => {
    const request = getRequest();
    if (isServerFnRequest(request)) {
        guardGameRequest(request, [adminApiRateLimit]);
    }
    setResponseHeader("Cache-Control", "private, no-store");
    const admin = await requireAdminUser(sessionStore(), request);
    return next({ context: { admin } });
});

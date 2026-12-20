// Marks this module server-only: it checks admin credentials.
import "@tanstack/react-start/server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { adminToken } from "@/lib/admin/admin-config";
import { sessionUser } from "@/lib/admin/admin-session";
import type { AdminUser } from "@/lib/admin/admin-session";
import type { SessionStore } from "@/lib/admin/session-store";

/** Who makes an admin request: a signed-in account, or a script with the token. */
export type AdminPrincipal =
    { kind: "session"; user: AdminUser } | { kind: "token" };

/** Whether `a` and `b` are equal, in time that does not depend on where they differ. */
export function constantTimeEqual(a: string, b: string): boolean {
    // Hashing first gives both sides the same length, which timingSafeEqual needs.
    return timingSafeEqual(
        createHash("sha256").update(a).digest(),
        createHash("sha256").update(b).digest(),
    );
}

/**
 * Whether `authorization`, an `Authorization` header, is
 * `Bearer $TRACKDOWN_ADMIN_TOKEN`. Always `false` while the token is unset.
 */
export function bearerTokenMatches(authorization: string): boolean {
    const token = adminToken();
    const sent = /^Bearer[ ]+(\S+)$/i.exec(authorization.trim())?.[1];
    return token != null && sent != null && constantTimeEqual(sent, token);
}

/**
 * Who `request` is, for the admin API, or `null`. A request with an
 * `Authorization` header is judged on that header alone, so a wrong token is
 * refused even from a browser that also holds a session cookie.
 */
export async function adminPrincipal(
    store: SessionStore,
    request: Request,
): Promise<AdminPrincipal | null> {
    const authorization = request.headers.get("Authorization");
    if (authorization != null) {
        return bearerTokenMatches(authorization) ? { kind: "token" } : null;
    }
    const user = await sessionUser(store, request);
    return user == null ? null : { kind: "session", user };
}

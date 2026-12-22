// Marks this module server-only: it reads the admin session.
import "@tanstack/react-start/server-only";
import { sessionUser } from "@/lib/admin/admin-session";
import type { AdminUser } from "@/lib/admin/admin-session";
import type { SessionStore } from "@/lib/admin/session-store";
import type { AdminStatus } from "@/lib/admin/admin-status-schema";
import { ApiError } from "@/lib/api/api-error";

/**
 * Who `request`'s session signs in, for a server function only an admin may
 * call: `not_found` while the admin area is off, `unknown_client` for
 * anyone else.
 */
export async function requireAdminUser(
    store: SessionStore | null,
    request: Request,
): Promise<AdminUser> {
    if (store == null) {
        throw new ApiError("not_found", "the admin area is off here");
    }
    const user = await sessionUser(store, request);
    if (user == null) {
        throw new ApiError(
            "unknown_client",
            "your session has ended; sign in again at /admin",
        );
    }
    return user;
}

/**
 * What the admin page shows for `request`: off (no session store, as on
 * Preview), signed out, or who is signed in.
 */
export async function adminStatus(
    store: SessionStore | null,
    request: Request,
): Promise<AdminStatus> {
    if (store == null) return { state: "off" };
    const user = await sessionUser(store, request);
    return user == null
        ? { state: "signed-out" }
        : { state: "signed-in", login: user.login, dev: user.dev };
}

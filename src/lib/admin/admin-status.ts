// Marks this module server-only: it reads the admin session.
import "@tanstack/react-start/server-only";
import { sessionUser } from "@/lib/admin/admin-session";
import type { SessionStore } from "@/lib/admin/session-store";
import type { AdminStatus } from "@/lib/admin/admin-status-schema";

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

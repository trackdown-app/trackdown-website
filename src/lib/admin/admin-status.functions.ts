import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { adminStatus } from "@/lib/admin/admin-status";
import type { AdminStatus } from "@/lib/admin/admin-status-schema";
import { sessionStore } from "@/lib/admin/session-store";
import { readGuardMiddleware } from "@/lib/api/server-fn-guard";

/** The admin page's state, read from this request's session cookie. */
export const getAdminStatusFn = createServerFn({ method: "GET" })
    .middleware([readGuardMiddleware])
    .handler((): Promise<AdminStatus> => {
        setResponseHeader("Cache-Control", "private, no-store");
        return adminStatus(sessionStore(), getRequest());
    });

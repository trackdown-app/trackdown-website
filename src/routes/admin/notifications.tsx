import { createFileRoute, redirect } from "@tanstack/react-router";
import { NotificationsPage } from "@/components/admin/notifications-page";
import { getAdminStatusFn } from "@/lib/admin/admin-status.functions";
import { campaignsQueryOptions } from "@/lib/admin/notifications.queries";
import { m } from "@/paraglide/messages";

/**
 * The admin's push notifications (docs/admin.md#notifications). Anyone not
 * signed in goes to `/admin`, which has the way in; the server functions
 * check the session again. Never indexed, never kept by a cache.
 */
export const Route = createFileRoute("/admin/notifications")({
    loader: async ({ context }) => {
        const status = await getAdminStatusFn();
        if (status.state !== "signed-in") {
            throw redirect({ to: "/admin" });
        }
        // Never throws: without the list the page still composes, and says so.
        await context.queryClient.prefetchQuery(campaignsQueryOptions());
    },
    staleTime: 0,
    headers: () => ({
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
    }),
    head: () => ({
        meta: [
            { title: `Push notifications · Admin · ${m["site.name"]()}` },
            { name: "robots", content: "noindex, nofollow" },
        ],
    }),
    component: NotificationsPage,
});

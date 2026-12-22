import { createFileRoute } from "@tanstack/react-router";
import { m } from "@/paraglide/messages";
import { AdminPage } from "@/components/admin/admin-page";
import { getAdminStatusFn } from "@/lib/admin/admin-status.functions";
import { adminSearchSchema } from "@/lib/admin/admin-status-schema";

/**
 * The admin area's page (docs/admin.md): who is signed in, or the way in.
 * Never indexed, never in the sitemap, never kept by a cache.
 */
export const Route = createFileRoute("/admin/")({
    validateSearch: adminSearchSchema,
    // Read on every visit: a sign-in or sign-out reloads the document.
    loader: () => getAdminStatusFn(),
    staleTime: 0,
    headers: () => ({
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
    }),
    head: () => ({
        meta: [
            { title: `Admin · ${m["site.name"]()}` },
            { name: "robots", content: "noindex, nofollow" },
        ],
    }),
    component: Admin,
});

function Admin() {
    const status = Route.useLoaderData();
    const { error } = Route.useSearch();
    return <AdminPage status={status} error={error} />;
}

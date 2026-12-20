import { createFileRoute } from "@tanstack/react-router";
import { adminLogout } from "@/lib/admin/admin-sign-in";

// The admin page's Sign out form posts here (docs/admin.md#signing-out).
export const Route = createFileRoute("/admin/logout")({
    server: { handlers: { POST: ({ request }) => adminLogout(request) } },
});

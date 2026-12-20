import { createFileRoute } from "@tanstack/react-router";
import { adminCallback } from "@/lib/admin/admin-sign-in";

// Where GitHub sends the browser back to (docs/admin.md#signing-in). The
// OAuth app's callback URL names this path.
export const Route = createFileRoute("/admin/auth/callback")({
    server: { handlers: { GET: ({ request }) => adminCallback(request) } },
});

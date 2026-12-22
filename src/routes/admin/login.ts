import { createFileRoute } from "@tanstack/react-router";
import { adminLogin } from "@/lib/admin/admin-sign-in";

// Sends the browser to GitHub to sign in (docs/admin.md#signing-in).
export const Route = createFileRoute("/admin/login")({
    server: { handlers: { GET: ({ request }) => adminLogin(request) } },
});

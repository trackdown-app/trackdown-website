import { createFileRoute } from "@tanstack/react-router";
import { adminSessionHandlers } from "@/lib/admin/admin-api";

export const Route = createFileRoute("/api/admin/session")({
    server: { handlers: adminSessionHandlers },
});

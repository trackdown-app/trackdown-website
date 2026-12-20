import { createFileRoute } from "@tanstack/react-router";
import { adminUnknownHandlers } from "@/lib/admin/admin-api";

export const Route = createFileRoute("/api/admin/$")({
    server: { handlers: adminUnknownHandlers },
});

import { createFileRoute } from "@tanstack/react-router";
import { notificationsHandlers } from "@/lib/admin/admin-notifications-api";

export const Route = createFileRoute("/api/admin/notifications/")({
    server: { handlers: notificationsHandlers.collection },
});

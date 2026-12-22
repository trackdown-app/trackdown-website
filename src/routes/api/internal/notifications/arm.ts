import { createFileRoute } from "@tanstack/react-router";
import { armHandlers } from "@/lib/push/campaign-handlers";

export const Route = createFileRoute("/api/internal/notifications/arm")({
    server: { handlers: armHandlers },
});

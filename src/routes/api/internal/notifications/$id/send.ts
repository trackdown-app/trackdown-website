import { createFileRoute } from "@tanstack/react-router";
import { sendSlotHandlers } from "@/lib/push/campaign-handlers";

export const Route = createFileRoute("/api/internal/notifications/$id/send")({
    server: { handlers: sendSlotHandlers },
});

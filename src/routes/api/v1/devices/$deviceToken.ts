import { createFileRoute } from "@tanstack/react-router";
import { deviceHandlers } from "@/lib/api/v1-handlers";

export const Route = createFileRoute("/api/v1/devices/$deviceToken")({
    server: { handlers: deviceHandlers },
});

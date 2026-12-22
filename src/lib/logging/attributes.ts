import { z } from "@/lib/zod";
import type { Attributes } from "@opentelemetry/api";
import { ApiError, apiErrorCodeSchema } from "@/lib/api/api-error";
import { appVersionPattern } from "@/lib/api/client-headers";
import { networkIdSchema } from "@/lib/data/networks";

export const functionNameSchema = z.enum([
    "getConsentFn",
    "getMetaFn",
    "getTodayPuzzleFn",
    "getPuzzleArchiveFn",
    "getStationsFn",
    "submitGuessFn",
    "revealAnswerFn",
    "getAdminStatusFn",
    "getCampaignsFn",
    "getAudienceCountFn",
    "createCampaignFn",
    "cancelCampaignFn",
    "sendTestNotificationFn",
    "unknown",
]);

export const routeSchema = z.enum([
    "/consent",
    "/",
    "/hoe-te-spelen",
    "/over",
    "/privacy",
    "/voorwaarden",
    "/robots.txt",
    "/sitemap.xml",
    "/{network}",
    "/{network}/archief",
    "/{network}/archief/{number}",
    "/admin",
    "/admin/login",
    "/admin/auth/callback",
    "/admin/logout",
    "/admin/notifications",
    "/api/admin/session",
    "/api/admin/notifications",
    "/api/admin/notifications/test",
    "/api/admin/notifications/{id}",
    "/api/admin/{operation}",
    "/api/internal/notifications/arm",
    "/api/internal/notifications/{id}/send",
    "/api/v1/attest",
    "/api/v1/attest/challenge",
    "/api/v1/devices/{deviceToken}",
    "/api/v1/meta",
    "/api/v1/openapi.json",
    "/api/v1/{network}/stations",
    "/api/v1/{network}/puzzles",
    "/api/v1/{network}/puzzles/today",
    "/api/v1/{network}/puzzles/{number}/guesses",
    "/api/v1/{network}/puzzles/{number}/reveal",
    "/_serverFn/{id}",
    "unknown",
]);

export const refusalReasonSchema = z.enum([
    "missing_client_key",
    "unknown_client_key",
    "missing_app_version",
    "invalid_app_version",
    "cross_origin",
    "rate_limited",
    "attest_failed",
    "attest_store_unavailable",
    "admin_unauthenticated",
    "admin_not_allowed",
    "admin_oauth_failed",
    "qstash_signature",
    "cron_secret",
]);

// Values as well as keys are constrained: an attacker cannot put a station
// code in a URL, an error message or an otherwise approved string field.
const attributesSchema = z.object({
    "http.request.method": z
        .enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "OTHER"])
        .optional(),
    "http.response.status_code": z.number().int().min(100).max(599).optional(),
    "http.server.request.duration_ms": z.number().nonnegative().optional(),
    "http.route": routeSchema.optional(),
    "request.kind": z.enum(["page", "api", "server-function", "unknown"]).optional(),
    "code.function.name": functionNameSchema.optional(),
    "trackdown.network": networkIdSchema.optional(),
    "trackdown.puzzle.number": z.number().int().positive().optional(),
    "trackdown.outcome": z
        .enum(["ok", "refused", "error", "cancelled", ...apiErrorCodeSchema.options])
        .optional(),
    "trackdown.refusal_reason": refusalReasonSchema.optional(),
    "trackdown.app_version": z.string().regex(appVersionPattern).optional(),
    "trackdown.attest.unavailable": z.boolean().optional(),
    "error.type": z
        .enum(["internal_error", ...apiErrorCodeSchema.options])
        .optional(),
});

export type TelemetryAttributes = z.output<typeof attributesSchema>;

/** Last boundary before console output or the span batch; unknown fields disappear. */
export function safeAttributes(attributes: Attributes): TelemetryAttributes {
    const parsed = attributesSchema.safeParse(attributes);
    return parsed.success ? parsed.data : {};
}

/** Never inspect an error's message, stack, cause, name or custom properties. */
export function errorAttributes(error: unknown): TelemetryAttributes {
    const code = error instanceof ApiError ? error.code : "internal_error";
    return { "error.type": code, "trackdown.outcome": code };
}

/** Only the network and puzzle number may leave an operation's input. */
export function operationAttributes(input: unknown): TelemetryAttributes {
    if (typeof input !== "object" || input == null) return {};
    const network = networkIdSchema.safeParse(
        "network" in input ? input.network : undefined,
    );
    const number = z.coerce
        .number()
        .int()
        .positive()
        .safeParse("number" in input ? input.number : undefined);
    return {
        ...(network.success ? { "trackdown.network": network.data } : {}),
        ...(number.success ? { "trackdown.puzzle.number": number.data } : {}),
    };
}

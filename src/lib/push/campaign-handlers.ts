// Marks this module server-only: it answers QStash and Vercel Cron.
import "@tanstack/react-start/server-only";
import { constantTimeEqual } from "@/lib/admin/admin-auth";
import { ApiError } from "@/lib/api/api-error";
import { readBoundedBody } from "@/lib/api/request-guard";
import { errorResponse, jsonResponse, toApiError } from "@/lib/api/rest";
import type { RestContext, RestHandler } from "@/lib/api/rest";
import type { TelemetryAttributes } from "@/lib/logging/attributes";
import { createLogger } from "@/lib/logging/logger";
import { armCampaigns, campaignContext, sendSlot } from "@/lib/push/campaigns";
import type { CampaignContext } from "@/lib/push/campaigns";
import { qstashSigned, slotRetries } from "@/lib/push/qstash";
import { z } from "@/lib/zod";

// The routes under `/api/internal/notifications` (docs/push.md#scheduling),
// called by QStash and Vercel Cron only. Not part of the public API: they
// are not in `openapi.json`, and each proves its caller in its own way.

const log = createLogger("push");

/** QStash sends the slots without a body. */
const maxBodyBytes = 1024;

function refused(
    reason: NonNullable<TelemetryAttributes["trackdown.refusal_reason"]>,
): Response {
    log.warn("Push campaign call refused", { "trackdown.refusal_reason": reason });
    return errorResponse(
        new ApiError("unknown_client", "this route is not for this caller"),
    );
}

const slotInputSchema = z.object({
    id: z.uuid(),
    slot: z
        .string()
        .regex(/^\d{1,15}$/)
        .transform(Number),
    /** `Upstash-Retried`: 0 on the first attempt. */
    retried: z.coerce.number().int().nonnegative().catch(0),
});

/**
 * `POST /api/internal/notifications/{id}/send?slot=…`: sends one slot when
 * QStash asks for it. Any answer but a 2xx makes QStash try again, so a
 * campaign that is cancelled, done or gone is a 200.
 */
export async function sendSlotHandler(
    { request, params }: RestContext,
    context: CampaignContext = campaignContext,
): Promise<Response> {
    const body = await readBoundedBody(request, maxBodyBytes);
    if (
        !body.ok ||
        !(await qstashSigned(request, new TextDecoder().decode(body.bytes)))
    ) {
        return refused("qstash_signature");
    }
    const input = slotInputSchema.safeParse({
        id: params["id"],
        slot: new URL(request.url).searchParams.get("slot"),
        retried: request.headers.get("Upstash-Retried") ?? 0,
    });
    if (!input.success) {
        return errorResponse(
            new ApiError("invalid_input", z.prettifyError(input.error)),
        );
    }
    const { id, slot, retried } = input.data;
    try {
        const outcome = await sendSlot(
            { id, slot, lastAttempt: retried >= slotRetries },
            context,
        );
        return jsonResponse({ outcome });
    } catch (error) {
        return errorResponse(toApiError(error));
    }
}

/**
 * `GET /api/internal/notifications/arm`: the daily Vercel Cron, which sends
 * `Authorization: Bearer $CRON_SECRET`. Refused while the secret is unset.
 */
export async function armHandler(
    { request }: RestContext,
    context: CampaignContext = campaignContext,
): Promise<Response> {
    const secret = process.env["CRON_SECRET"] ?? "";
    const authorization = request.headers.get("Authorization") ?? "";
    if (secret === "" || !constantTimeEqual(authorization, `Bearer ${secret}`)) {
        return refused("cron_secret");
    }
    try {
        const result = await armCampaigns(context);
        return jsonResponse(result, result.failed > 0 ? 503 : 200);
    } catch (error) {
        return errorResponse(toApiError(error));
    }
}

/** The 405 answer of a route whose one method is `allow`. */
function only(allow: string): RestHandler {
    return ({ request }) => {
        const response = errorResponse(
            new ApiError(
                "method_not_allowed",
                `${request.method} is not allowed here; use ${allow}`,
            ),
        );
        response.headers.set("Allow", allow);
        return Promise.resolve(response);
    };
}

export const sendSlotHandlers = {
    POST: (context: RestContext) => sendSlotHandler(context),
    ANY: only("POST"),
};

export const armHandlers = {
    GET: (context: RestContext) => armHandler(context),
    ANY: only("GET"),
};

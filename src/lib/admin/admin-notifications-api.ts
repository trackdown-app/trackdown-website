// Marks this module server-only: it answers the admin API.
import "@tanstack/react-start/server-only";
import { adminGuarded, adminMethodNotAllowed } from "@/lib/admin/admin-api";
import type { AdminApiHandler } from "@/lib/admin/admin-api";
import type { AdminDeps } from "@/lib/admin/admin-sign-in";
import { ApiError } from "@/lib/api/api-error";
import {
    errorResponse,
    jsonResponse,
    restGet,
    restPost,
    toApiError,
} from "@/lib/api/rest";
import {
    createCampaignInputSchema,
    testNotificationInputSchema,
} from "@/lib/push/campaign-schemas";
import {
    campaignContext,
    cancelCampaign,
    createCampaign,
    listCampaigns,
    sendTestNotification,
} from "@/lib/push/campaigns";
import type { CampaignContext } from "@/lib/push/campaigns";
import { z } from "@/lib/zod";

// `/api/admin/notifications` (docs/admin.md#notifications): push campaigns
// for scripts, over the services the admin page's server functions call.

/** Who made a campaign sent with the admin token instead of a session. */
export const tokenCreator = "admin token";

/** The routes' handlers; a test gives its own session store and push services. */
export function adminNotificationsHandlers(
    context: CampaignContext = campaignContext,
    deps?: () => AdminDeps,
) {
    function guarded(handler: AdminApiHandler) {
        return adminGuarded(handler, deps);
    }

    return {
        /** `/api/admin/notifications` */
        collection: {
            GET: guarded(
                restGet(z.object({}), async () => ({
                    notifications: await listCampaigns(context),
                })),
            ),
            POST: guarded(({ admin, ...call }) =>
                restPost(createCampaignInputSchema, (input) =>
                    createCampaign(
                        input,
                        admin.kind === "token" ? tokenCreator : admin.user.login,
                        context,
                    ),
                )(call),
            ),
            ANY: guarded(adminMethodNotAllowed("GET, POST")),
        },
        /**
         * `/api/admin/notifications/{id}`. Answers the campaign rather than
         * 204: one that was already sent stays `sent`, which its status says.
         */
        one: {
            DELETE: guarded(async ({ params }) => {
                const id = z.uuid().safeParse(params["id"]);
                if (!id.success) {
                    return errorResponse(
                        new ApiError("invalid_input", z.prettifyError(id.error)),
                    );
                }
                try {
                    return jsonResponse(await cancelCampaign(id.data, context));
                } catch (error) {
                    return errorResponse(toApiError(error));
                }
            }),
            ANY: guarded(adminMethodNotAllowed("DELETE")),
        },
        /** `/api/admin/notifications/test` */
        test: {
            POST: guarded(
                restPost(testNotificationInputSchema, (input) =>
                    sendTestNotification(input, context),
                ),
            ),
            ANY: guarded(adminMethodNotAllowed("POST")),
        },
    };
}

export const notificationsHandlers = adminNotificationsHandlers();

import { createServerFn } from "@tanstack/react-start";
import { adminGuardMiddleware } from "@/lib/admin/admin-fn-guard";
import {
    campaignAudienceSchema,
    createCampaignInputSchema,
    testNotificationInputSchema,
} from "@/lib/push/campaign-schemas";
import {
    cancelCampaign,
    countAudience,
    createCampaign,
    listCampaigns,
    sendTestNotification,
} from "@/lib/push/campaigns";
import { z } from "@/lib/zod";

// What the notifications page reads and does (docs/admin.md#notifications).
// `/api/admin/notifications` is the same for scripts.

export const getCampaignsFn = createServerFn({ method: "GET" })
    .middleware([adminGuardMiddleware])
    .handler(() => listCampaigns());

/** How many devices an audience has now. For the page only. */
export const getAudienceCountFn = createServerFn({ method: "GET" })
    .middleware([adminGuardMiddleware])
    .validator(campaignAudienceSchema)
    .handler(({ data }) => countAudience(data));

export const createCampaignFn = createServerFn({ method: "POST" })
    .middleware([adminGuardMiddleware])
    .validator(createCampaignInputSchema)
    .handler(({ data, context }) => createCampaign(data, context.admin.login));

export const cancelCampaignFn = createServerFn({ method: "POST" })
    .middleware([adminGuardMiddleware])
    .validator(z.object({ id: z.uuid() }))
    .handler(({ data }) => cancelCampaign(data.id));

export const sendTestNotificationFn = createServerFn({ method: "POST" })
    .middleware([adminGuardMiddleware])
    .validator(testNotificationInputSchema)
    .handler(({ data }) => sendTestNotification(data));

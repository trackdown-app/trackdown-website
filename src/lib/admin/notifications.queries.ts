import { queryOptions } from "@tanstack/react-query";
import {
    getAudienceCountFn,
    getCampaignsFn,
} from "@/lib/admin/notifications.functions";
import type { Campaign, CampaignAudience } from "@/lib/push/campaign-schemas";

/** How often the list is read again while a notification is still to finish. */
const openRefreshMs = 15_000;

/** How often the devices on screen are counted again. */
const countRefreshMs = 60_000;

/** How long an audience must stay as it is before its devices are counted. */
const countDelayMs = 300;

/**
 * How long a `draft` may still be being made: longer than a function on
 * Vercel runs (300 s). One older than this was never finished.
 */
export const makingMs = 6 * 60 * 1000;

/**
 * Whether more may still happen to a campaign: it is to be sent, or was
 * still being made when the list was read (`readAt`, ms).
 */
export function isOpenCampaign(
    { status, createdAt }: Pick<Campaign, "status" | "createdAt">,
    readAt: number,
): boolean {
    return (
        status === "scheduled" ||
        status === "sending" ||
        (status === "draft" && readAt - createdAt < makingMs)
    );
}

export function campaignsQueryOptions() {
    return queryOptions({
        queryKey: ["adminNotifications", "list"],
        queryFn: () => getCampaignsFn(),
        staleTime: 0,
        refetchInterval: ({ state: { data, dataUpdatedAt } }) =>
            data?.some((campaign) => isOpenCampaign(campaign, dataUpdatedAt)) ===
            true
                ? openRefreshMs
                : false,
    });
}

export function audienceCountQueryOptions(audience: CampaignAudience) {
    return queryOptions({
        queryKey: ["adminNotifications", "audience", audience],
        // Reading `signal` makes TanStack Query drop this once nothing shows
        // the audience any more, so ticking several boxes counts only the last.
        queryFn: async ({ signal }) => {
            await new Promise((resolve) => {
                setTimeout(resolve, countDelayMs);
            });
            signal.throwIfAborted();
            return getAudienceCountFn({ data: audience });
        },
        refetchInterval: countRefreshMs,
    });
}

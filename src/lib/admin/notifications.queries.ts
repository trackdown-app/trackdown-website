import { queryOptions } from "@tanstack/react-query";
import {
    getAudienceCountFn,
    getCampaignsFn,
} from "@/lib/admin/notifications.functions";
import type { CampaignAudience } from "@/lib/push/campaign-schemas";

/** How often the list is read again while a notification is still to finish. */
const openRefreshMs = 15_000;

export function campaignsQueryOptions() {
    return queryOptions({
        queryKey: ["adminNotifications", "list"],
        queryFn: () => getCampaignsFn(),
        staleTime: 0,
        refetchInterval: (query) =>
            query.state.data?.some(
                ({ status }) => status === "scheduled" || status === "sending",
            ) === true
                ? openRefreshMs
                : false,
    });
}

export function audienceCountQueryOptions(audience: CampaignAudience) {
    return queryOptions({
        queryKey: ["adminNotifications", "audience", audience],
        queryFn: () => getAudienceCountFn({ data: audience }),
    });
}

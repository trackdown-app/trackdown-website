import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
    audienceText,
    countText,
    deliveryText,
    localeNames,
    statusNames,
} from "@/lib/admin/campaign-text";
import { composeLocales } from "@/lib/admin/compose-fields";
import type { Campaign } from "@/lib/push/campaign-schemas";

type CampaignItemProps = {
    campaign: Campaign;
    /** Asks to cancel it; absent for one that is over. */
    onCancel?: () => void;
};

/** How far a campaign with several moments is, or `null` when there is nothing to say. */
function progressText({ slots, status }: Campaign): string | null {
    const missed = slots.filter(({ state }) => state === "missed").length;
    const done = slots.filter(({ state }) => state === "done").length;
    const parts = [
        ...(status === "sending" && slots.length > 1
            ? [`${done} of ${countText(slots.length, "moment")} done`]
            : []),
        ...(missed > 0 ? [`${countText(missed, "moment")} missed`] : []),
    ];
    return parts.length > 0 ? parts.join(", ") : null;
}

/** One notification in the list: its text, status, counts, and a way to cancel it. */
export function CampaignItem({ campaign, onCancel }: CampaignItemProps) {
    const { content, status, sentCount, failedCount } = campaign;
    const progress = progressText(campaign);
    const open = onCancel != null;
    return (
        <li className="flex flex-col gap-2 border-t border-rule py-5 first:border-t-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <h4 className="min-w-0 text-lg leading-snug font-semibold wrap-anywhere">
                    {content.en.title}
                </h4>
                <Badge variant={open ? "default" : "secondary"}>
                    {status === "draft" && open ? "Being made" : statusNames[status]}
                </Badge>
            </div>
            <p className="wrap-anywhere whitespace-pre-line">{content.en.body}</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[15px] wrap-anywhere">
                <dt className="text-muted-foreground">When</dt>
                <dd>
                    {deliveryText(campaign.delivery, campaign.createdAt)}
                    {progress != null && ` (${progress})`}
                </dd>
                <dt className="text-muted-foreground">To</dt>
                <dd>{audienceText(campaign.audience)}</dd>
                <dt className="text-muted-foreground">Languages</dt>
                <dd>
                    {composeLocales
                        .filter((locale) => content[locale] != null)
                        .map((locale) => localeNames[locale])
                        .join(", ")}
                </dd>
                <dt className="text-muted-foreground">Opens</dt>
                <dd>{campaign.link}</dd>
                <dt className="text-muted-foreground">Made by</dt>
                <dd>{campaign.createdBy}</dd>
                <dt className="text-muted-foreground">Result</dt>
                <dd>
                    {`${sentCount.toLocaleString("en-US")} sent, ${failedCount.toLocaleString("en-US")} failed`}
                </dd>
            </dl>
            {onCancel != null && (
                <Button
                    variant="outline"
                    className="mt-1 self-start"
                    onClick={onCancel}
                >
                    Cancel
                    <span className="sr-only">{` ${content.en.title}`}</span>
                </Button>
            )}
        </li>
    );
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { CampaignItem } from "@/components/admin/campaign-item";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { cancelCampaignFn } from "@/lib/admin/notifications.functions";
import {
    campaignsQueryOptions,
    isOpenCampaign,
} from "@/lib/admin/notifications.queries";
import type { Campaign } from "@/lib/push/campaign-schemas";

const partHeading = "font-condensed text-[28px] leading-none font-bold";

/**
 * The notifications still to finish and the ones that are over, read again
 * while any is open. One dialog for every row, so it outlives a row that
 * moves to the other part once it is cancelled.
 */
export function CampaignList() {
    const queryClient = useQueryClient();
    const {
        data: campaigns,
        dataUpdatedAt,
        error,
    } = useQuery(campaignsQueryOptions());
    const [cancelling, setCancelling] = useState<Campaign | null>(null);
    /** The one asked about last, so the dialog keeps its text while it closes. */
    const [asked, setAsked] = useState<Campaign | null>(null);
    const headingRef = useRef<HTMLHeadingElement>(null);
    /** Whether the dialog closes because it was cancelled: its button then goes. */
    const cancelledRef = useRef(false);
    const cancel = useMutation({
        mutationFn: (id: string) => cancelCampaignFn({ data: { id } }),
        onSuccess: () => {
            cancelledRef.current = true;
            setCancelling(null);
        },
        // Not returned: the mutation would only succeed once the list is read.
        onSettled: () => {
            void queryClient.invalidateQueries({
                queryKey: campaignsQueryOptions().queryKey,
            });
        },
    });

    const open =
        campaigns?.filter((campaign) => isOpenCampaign(campaign, dataUpdatedAt)) ??
        [];
    const over = campaigns?.filter((campaign) => !open.includes(campaign)) ?? [];

    let message: string | null = null;
    if (cancel.data?.status === "sent") {
        message = "It was already sent, so there was nothing left to cancel.";
    } else if (cancel.data != null) {
        message = `Cancelled: ${cancel.data.content.en.title}.`;
    }

    return (
        <section
            aria-labelledby="notifications-list"
            className="flex flex-col gap-6"
        >
            <h2
                id="notifications-list"
                ref={headingRef}
                tabIndex={-1}
                className="font-condensed text-[40px] leading-none font-extrabold"
            >
                Notifications
            </h2>
            <p role="status" className={message == null ? "sr-only" : undefined}>
                {message}
            </p>
            {error != null && (
                <p role="alert" className="text-destructive">
                    {`The list could not be read: ${error.message}.`}
                </p>
            )}
            {campaigns == null && error == null && <p>Loading…</p>}
            {campaigns != null && (
                <>
                    <div className="flex flex-col gap-2">
                        <h3 className={partHeading}>Scheduled</h3>
                        {open.length === 0 ? (
                            <p className="text-muted-foreground">
                                Nothing is waiting to be sent.
                            </p>
                        ) : (
                            <ul>
                                {open.map((campaign) => (
                                    <CampaignItem
                                        key={campaign.id}
                                        campaign={campaign}
                                        onCancel={() => {
                                            cancel.reset();
                                            cancelledRef.current = false;
                                            setAsked(campaign);
                                            setCancelling(campaign);
                                        }}
                                    />
                                ))}
                            </ul>
                        )}
                    </div>
                    <div className="flex flex-col gap-2">
                        <h3 className={partHeading}>Sent and cancelled</h3>
                        {over.length === 0 ? (
                            <p className="text-muted-foreground">
                                Nothing has been sent yet.
                            </p>
                        ) : (
                            <ul>
                                {over.map((campaign) => (
                                    <CampaignItem
                                        key={campaign.id}
                                        campaign={campaign}
                                    />
                                ))}
                            </ul>
                        )}
                    </div>
                </>
            )}
            <ConfirmDialog
                open={cancelling != null}
                title="Cancel this notification?"
                confirmLabel="Cancel notification"
                pending={cancel.isPending}
                error={
                    cancel.isError
                        ? `It was not cancelled: ${cancel.error.message}.`
                        : null
                }
                onConfirm={() => {
                    if (cancelling != null) {
                        cancel.mutate(cancelling.id);
                    }
                }}
                onClose={() => {
                    setCancelling(null);
                }}
                finalFocus={() =>
                    cancelledRef.current ? (headingRef.current ?? true) : true
                }
            >
                {asked != null && (
                    <>
                        <p className="font-semibold">{asked.content.en.title}</p>
                        <p className="text-muted-foreground">
                            Nothing more is sent. Devices that already have it keep
                            it, and it cannot be started again.
                        </p>
                    </>
                )}
            </ConfirmDialog>
        </section>
    );
}

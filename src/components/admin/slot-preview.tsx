import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { SlotRow } from "@/components/admin/slot-row";
import { FieldDescription } from "@/components/ui/field-description";
import { countText } from "@/lib/admin/campaign-text";
import { allZones } from "@/lib/admin/compose-fields";
import { audienceCountQueryOptions } from "@/lib/admin/notifications.queries";
import type { CampaignAudience } from "@/lib/push/campaign-schemas";
import { previewSlots } from "@/lib/push/campaign-slots";
import { useNow } from "@/lib/use-now";

type SlotPreviewProps = {
    /** A whole `YYYY-MM-DDTHH:mm`. */
    localTime: string;
    ifPassed: "send" | "skip";
    audience: CampaignAudience | null;
};

const minuteMs = 60_000;

/**
 * When a local time is sent around the world (docs/push.md#slots): the
 * moments with a matching device, then, folded away, the ones without. A
 * moment that has passed says what happens there.
 */
export function SlotPreview({ localTime, ifPassed, audience }: SlotPreviewProps) {
    const minute = Math.floor(useNow() / minuteMs) * minuteMs;
    const { data: count } = useQuery({
        ...audienceCountQueryOptions(audience ?? { kind: "everyone" }),
        enabled: audience != null,
    });
    const devices = useMemo(
        () =>
            new Map(
                audience == null
                    ? []
                    : count?.zones.map((each) => [each.zone, each.devices]),
            ),
        [audience, count],
    );
    const slots = useMemo(
        () => previewSlots(localTime, [...allZones(), ...devices.keys()], minute),
        [localTime, devices, minute],
    );
    const filled = slots.filter(({ zones }) =>
        zones.some((zone) => devices.has(zone)),
    );
    const empty = slots.filter((slot) => !filled.includes(slot));
    const passed = slots
        .filter((slot) => slot.passed)
        .reduce((sum, { zones }) => sum + zones.length, 0);

    return (
        <section
            aria-label="When it is sent"
            className="flex flex-col gap-3 rounded-lg border border-rule bg-surface p-4"
        >
            <FieldDescription>
                {`${countText(slots.length, "moment")} around the world, in Amsterdam time. `}
                {passed === 0
                    ? "It has not passed anywhere yet."
                    : `It has already passed in ${countText(passed, "time zone")}.`}
            </FieldDescription>
            {filled.length > 0 && (
                <ul aria-label="Moments with devices">
                    {filled.map((slot) => (
                        <SlotRow
                            key={slot.at}
                            slot={slot}
                            devices={devices}
                            ifPassed={ifPassed}
                        />
                    ))}
                </ul>
            )}
            {empty.length > 0 && (
                <details>
                    <summary className="flex min-h-11 cursor-pointer items-center font-medium underline underline-offset-4">
                        {`${countText(empty.length, "moment")} without a matching device now`}
                    </summary>
                    <ul aria-label="Moments without devices">
                        {empty.map((slot) => (
                            <SlotRow
                                key={slot.at}
                                slot={slot}
                                devices={devices}
                                ifPassed={ifPassed}
                            />
                        ))}
                    </ul>
                </details>
            )}
        </section>
    );
}

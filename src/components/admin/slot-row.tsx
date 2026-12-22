import { Badge } from "@/components/ui/badge";
import { amsterdamText, countText, zoneCity } from "@/lib/admin/campaign-text";
import type { PreviewSlot } from "@/lib/push/campaign-slots";

type SlotRowProps = {
    slot: PreviewSlot;
    /** How many matching devices each time zone has; one without any is absent. */
    devices: ReadonlyMap<string, number>;
    ifPassed: "send" | "skip";
};

/** How many zones a row names before "and … more". */
const namedZones = 4;

/** One moment of a local time: when it is in Amsterdam, where, and for how many. */
export function SlotRow({ slot, devices, ifPassed }: SlotRowProps) {
    const total = slot.zones.reduce(
        (sum, zone) => sum + (devices.get(zone) ?? 0),
        0,
    );
    // The zones with devices first: they are the ones that matter.
    const zones = [...slot.zones].sort(
        (a, b) => (devices.get(b) ?? 0) - (devices.get(a) ?? 0),
    );
    const more = zones.length - namedZones;
    return (
        <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-rule py-3 first:border-t-0">
            <span className="font-semibold">{amsterdamText(slot.at)}</span>
            {slot.passed && (
                <Badge variant="outline">
                    {ifPassed === "send"
                        ? "Passed: sent right away"
                        : "Passed: left out"}
                </Badge>
            )}
            <span className="ml-auto">{countText(total, "device")}</span>
            <span className="w-full text-[15px] text-muted-foreground">
                {zones.slice(0, namedZones).map(zoneCity).join(", ")}
                {more > 0 && ` and ${more} more`}
            </span>
        </li>
    );
}

import {
    networkIdSchema,
    networkIds,
    networks,
    regionName,
} from "@/lib/data/networks";
import { networkName } from "@/lib/game/network-name";
import type {
    CampaignAudience,
    CampaignDelivery,
    CampaignStatus,
} from "@/lib/push/campaign-schemas";
import { offsetAt } from "@/lib/push/campaign-slots";
import { pushTopicSchema } from "@/lib/push/device-schemas";
import type { PushTopic } from "@/lib/push/device-schemas";
import { locales } from "@/paraglide/runtime";
import type { Locale } from "@/paraglide/runtime";

// How the notifications page words a campaign (docs/admin.md#notifications).
// In English whatever the site's language, like the rest of the admin area.

export const amsterdam = "Europe/Amsterdam";

export const localeNames: Record<Locale, string> = {
    en: "English",
    nl: "Dutch",
    de: "German",
    fr: "French",
};

export const statusNames: Record<CampaignStatus, string> = {
    draft: "Not finished",
    scheduled: "Scheduled",
    sending: "Sending",
    sent: "Sent",
    cancelled: "Cancelled",
};

/** `upcoming:de` as "Upcoming: Germany"; a launched network keeps its own name. */
function topicName(topic: PushTopic): string {
    if (topic === "news") {
        return "News";
    }
    if (topic === "new-networks") {
        return "New networks";
    }
    const id = topic.slice("upcoming:".length);
    const network = networkIdSchema.safeParse(id);
    return `Upcoming: ${network.success ? networkName(network.data, "en") : regionName(id.toUpperCase(), "en")}`;
}

/** One choice in a list of the audience picker. */
export type Choice<Value extends string> = { value: Value; label: string };

export const topicChoices: ReadonlyArray<Choice<PushTopic>> =
    pushTopicSchema.options.map((topic) => ({
        value: topic,
        label: topicName(topic),
    }));

export const networkChoices = networkIds.map((id) => ({
    value: networks[id].id,
    label: networkName(id, "en"),
}));

export const localeChoices: ReadonlyArray<Choice<Locale>> = locales.map(
    (locale) => ({ value: locale, label: localeNames[locale] }),
);

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
];

/**
 * A clock's date and time, given as if it were UTC (ms): "Fri 25 Dec 2026,
 * 09:00". Written out here because browsers and Node word `Intl` dates
 * differently, which would break hydration.
 */
function clockText(clock: number): string {
    const date = new Date(clock);
    const time = date.toISOString().slice(11, 16);
    return `${weekdays[date.getUTCDay()]} ${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${time}`;
}

/** What Amsterdam's clock says at `instant` (ms). */
export function amsterdamText(instant: number): string {
    return clockText(instant + offsetAt(amsterdam, instant));
}

/** `YYYY-MM-DDTHH:mm`, a time on no clock in particular. */
export function localTimeText(localTime: string): string {
    return clockText(Date.parse(`${localTime}:00.000Z`));
}

/** `America/Argentina/Buenos_Aires` as "Buenos Aires". */
export function zoneCity(zone: string): string {
    return (zone.split("/").at(-1) ?? zone).replaceAll("_", " ");
}

/** `1 device`, `1,234 devices`. */
export function countText(count: number, noun: string): string {
    return `${count.toLocaleString("en-US")} ${noun}${count === 1 ? "" : "s"}`;
}

function anyOf<Value extends string>(
    name: string,
    values: ReadonlyArray<Value> | undefined,
    choices: ReadonlyArray<Choice<Value>>,
): ReadonlyArray<string> {
    if (values == null) {
        return [];
    }
    const labels = choices
        .filter(({ value }) => values.includes(value))
        .map(({ label }) => label);
    return [`${name}: ${labels.join(" or ")}`];
}

/** Who gets it, such as "Topic: News · Network: Belgium or Netherlands". */
export function audienceText(audience: CampaignAudience): string {
    return audience.kind === "everyone"
        ? "Everyone with a topic on"
        : [
              ...anyOf("Topic", audience.topics, topicChoices),
              ...anyOf("Network", audience.networks, networkChoices),
              ...anyOf("Language", audience.locales, localeChoices),
          ].join(" · ");
}

/** When it goes out. `createdAt` (ms) is the moment of one sent right away. */
export function deliveryText(
    delivery: CampaignDelivery,
    createdAt?: number,
): string {
    if (delivery.mode === "local") {
        const passed =
            delivery.ifPassed === "send"
                ? "right away where that has passed"
                : "left out where that has passed";
        return `${localTimeText(delivery.localTime)} on each device's clock, ${passed}`;
    }
    const at = delivery.at == null ? createdAt : Date.parse(delivery.at);
    return at == null ? "Right away" : `${amsterdamText(at)} in Amsterdam`;
}

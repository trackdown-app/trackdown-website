import { z } from "@/lib/zod";
import { networkIdSchema } from "@/lib/data/networks";
import { pushTopicSchema } from "@/lib/push/device-schemas";
import { locales } from "@/paraglide/runtime";

// What a push notification campaign is made of (docs/push.md#campaigns).
// Holds no server code, so the admin page can read it.

/** The text of a notification in one language. */
const campaignTextSchema = z.object({
    title: z.string().trim().min(1).max(100),
    body: z.string().trim().min(1).max(500),
});

export type CampaignText = z.output<typeof campaignTextSchema>;

/** The text per locale. English is required: a locale left out falls back to it. */
export const campaignContentSchema = z.object({
    en: campaignTextSchema,
    nl: campaignTextSchema.optional(),
    de: campaignTextSchema.optional(),
    fr: campaignTextSchema.optional(),
});

/**
 * Who gets it. `everyone` is every device with at least one topic; one
 * without any asked for nothing and never gets a campaign, as the privacy
 * policy says. `filtered` is every such device that matches each list given,
 * with any one of that list's values: `topics: ["news"], networks: ["nl",
 * "be"]` is the news subscribers who play either network. At least one list,
 * so a forgotten filter never reaches everyone.
 */
export const campaignAudienceSchema = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("everyone") }),
    z
        .object({
            kind: z.literal("filtered"),
            topics: z.array(pushTopicSchema).min(1).optional(),
            networks: z.array(networkIdSchema).min(1).optional(),
            locales: z.array(z.enum(locales)).min(1).optional(),
        })
        .refine(
            ({ topics, networks, locales: languages }) =>
                topics != null || networks != null || languages != null,
            "name at least one topic, network or locale",
        ),
]);

export type CampaignAudience = z.output<typeof campaignAudienceSchema>;

/** Whether `value` (`YYYY-MM-DDTHH:mm`) is a date and time that exists. */
function isCalendarTime(value: string): boolean {
    const time = Date.parse(`${value}:00.000Z`);
    return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

/**
 * When it is sent: at one instant for everyone (`at`, or right away without
 * it), or when the clock on each device says `localTime`. `ifPassed` is for
 * the time zones where that moment is already over when the campaign is
 * made: `send` sends there right away, `skip` leaves them out.
 */
export const campaignDeliverySchema = z.discriminatedUnion("mode", [
    z.object({
        mode: z.literal("instant"),
        at: z.iso.datetime({ offset: true }).optional(),
    }),
    z.object({
        mode: z.literal("local"),
        localTime: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "not YYYY-MM-DDTHH:mm")
            .refine(isCalendarTime, "not a date and time that exists"),
        ifPassed: z.enum(["send", "skip"]),
    }),
]);

export type CampaignDelivery = z.output<typeof campaignDeliverySchema>;

/** A path on the site, such as `/ret` or `/nl/archief/150`; never another host. */
export const campaignLinkSchema = z
    .string()
    .max(200)
    .regex(/^\/(?!\/)[^\s\\]*$/, "not a path on the site");

/** What an admin gives to make a campaign. */
export const createCampaignInputSchema = z.object({
    content: campaignContentSchema,
    audience: campaignAudienceSchema,
    link: campaignLinkSchema,
    delivery: campaignDeliverySchema,
});

export type CreateCampaignInput = z.output<typeof createCampaignInputSchema>;

/** The part of a campaign that never changes once it is made. */
export const campaignDefinitionSchema = createCampaignInputSchema.extend({
    id: z.uuid(),
    /** Who made it, such as a GitHub login; for the admin page only. */
    createdBy: z.string().min(1).max(100),
    /** When it was made (ms): what "already passed" is measured against. */
    createdAt: z.number().int().nonnegative(),
});

export type CampaignDefinition = z.output<typeof campaignDefinitionSchema>;

/**
 * - `draft`: still being made, or making it failed; never sent.
 * - `scheduled`: no slot has started.
 * - `sending`: at least one slot has started, and one is still to finish.
 * - `sent`: every slot is done or missed.
 * - `cancelled`: nothing more is sent.
 */
export const campaignStatusSchema = z.enum([
    "draft",
    "scheduled",
    "sending",
    "sent",
    "cancelled",
]);

export type CampaignStatus = z.output<typeof campaignStatusSchema>;

/** One moment a campaign sends at, and how far it is. */
export type CampaignSlot = {
    /** The moment (ms), which also names the slot. */
    at: number;
    /**
     * `pending` waits for the daily cron; `queued` is a QStash message;
     * `missed` is a local time that was over before it could be finished.
     */
    state: "pending" | "queued" | "done" | "missed";
};

export type Campaign = CampaignDefinition & {
    status: CampaignStatus;
    /** Devices APNs accepted it for. */
    sentCount: number;
    /** Devices it could not be sent to, a dead token included. */
    failedCount: number;
    slots: ReadonlyArray<CampaignSlot>;
};

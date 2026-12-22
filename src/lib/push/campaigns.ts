// Marks this module server-only: it reads the push stores and sends pushes.
import "@tanstack/react-start/server-only";
import { randomUUID } from "node:crypto";
import { ApiError } from "@/lib/api/api-error";
import { errorAttributes } from "@/lib/logging/attributes";
import { createLogger } from "@/lib/logging/logger";
import { apnsClientFromEnv } from "@/lib/push/apns";
import type { ApnsClient, ApnsNotification } from "@/lib/push/apns";
import {
    campaignDefinitionSchema,
    campaignStatusSchema,
} from "@/lib/push/campaign-schemas";
import type {
    Campaign,
    CampaignDefinition,
    CampaignSlot,
    CreateCampaignInput,
} from "@/lib/push/campaign-schemas";
import {
    beginScript,
    cancelScript,
    claimScript,
    createScript,
    finishScript,
    queuedScript,
    readScript,
    recordScript,
    unionScript,
} from "@/lib/push/campaign-scripts";
import { knownZones, slotOfZone, slotsOf } from "@/lib/push/campaign-slots";
import { deviceRedisFromEnv } from "@/lib/push/device-redis";
import type { DeviceRedis } from "@/lib/push/device-redis";
import { apnsEnvironmentSchema } from "@/lib/push/device-schemas";
import type { ApnsEnvironment } from "@/lib/push/device-schemas";
import { slotQueueFromEnv } from "@/lib/push/qstash";
import type { SlotQueue } from "@/lib/push/qstash";
import { z } from "@/lib/zod";
import { locales } from "@/paraglide/runtime";

// Push notification campaigns (docs/push.md#campaigns): stored in Redis,
// split into slots, queued at QStash, and sent through APNs when QStash
// calls back. A device is claimed in Redis before it is sent to, so nothing
// that runs twice sends twice.

const hourMs = 60 * 60 * 1000;

/** Slots this near (6 days) are queued; QStash's free plan delays up to 7. */
export const queueHorizonMs = 6 * 24 * hourMs;

/**
 * How long after its moment a queued slot counts as lost. QStash's last
 * retry comes about 33 minutes after the first try.
 */
export const overdueAfterMs = 2 * hourMs;

/** How long APNs keeps trying a device that is offline. */
export const expiresAfterMs = 24 * hourMs;

/** How long who got a campaign is kept after its last push: a week. */
export const sentKeptSeconds = 7 * 24 * 60 * 60;

/** Devices claimed, sent to and counted together. A crash loses at most one batch. */
const batchSize = 200;

const log = createLogger("push");

export type CampaignContext = {
    redis: () => DeviceRedis | null;
    queue: () => SlotQueue | null;
    apns: () => Pick<ApnsClient, "sendAll"> | null;
    now: () => Date;
};

/** The real thing, from the server's environment. */
export const campaignContext: CampaignContext = {
    redis: deviceRedisFromEnv,
    queue: slotQueueFromEnv,
    apns: apnsClientFromEnv,
    now: () => new Date(),
};

/** `value`, or `service_unavailable` for a part this deployment lacks. */
function available<T>(value: T | null): T {
    if (value == null) {
        throw new ApiError(
            "service_unavailable",
            "push notifications are not available on this deployment",
        );
    }
    return value;
}

/** A script's reply: a list, whose integers Upstash answers as numbers. */
const replySchema = z.array(z.coerce.string());

/** Runs a campaign script; a store failure is `service_unavailable`. */
async function run(
    context: CampaignContext,
    script: string,
    args: ReadonlyArray<string | number>,
    keys: ReadonlyArray<string> = [],
): Promise<ReadonlyArray<string>> {
    const redis = available(context.redis());
    try {
        return replySchema.parse(
            await redis.eval(script, [...keys], args.map(String)),
        );
    } catch (error) {
        log.error("Push campaign store failed", errorAttributes(error));
        throw new ApiError(
            "service_unavailable",
            "the push campaign store did not answer; try again later",
        );
    }
}

function parseDefinition(json: string | undefined): CampaignDefinition {
    return campaignDefinitionSchema.parse(JSON.parse(json ?? "null"));
}

function slotState(value: string): CampaignSlot["state"] {
    if (value === "done") {
        return "done";
    }
    return value.startsWith("queued:") ? "queued" : "pending";
}

/** The campaign `id`, or `null` when there is none. */
export async function getCampaign(
    id: string,
    context: CampaignContext = campaignContext,
): Promise<Campaign | null> {
    const [status, definition, sent, failed, ...fields] = await run(
        context,
        readScript,
        [id],
    );
    if (status == null) {
        return null;
    }
    const slots: Array<CampaignSlot> = [];
    for (let index = 0; index + 1 < fields.length; index += 2) {
        slots.push({
            at: Number(fields[index]),
            state: slotState(fields[index + 1] ?? ""),
        });
    }
    return {
        ...parseDefinition(definition),
        status: campaignStatusSchema.parse(status),
        sentCount: Number(sent),
        failedCount: Number(failed),
        slots: slots.sort((a, b) => a.at - b.at),
    };
}

/** The campaign `id`, or `not_found`. */
async function requireCampaign(
    id: string,
    context: CampaignContext,
): Promise<Campaign> {
    const campaign = await getCampaign(id, context);
    if (campaign == null) {
        throw new ApiError("not_found", "there is no notification with this id");
    }
    return campaign;
}

/** Deletes messages at QStash. A failure is only logged: a cancelled campaign ignores them. */
async function dropMessages(
    messageIds: ReadonlyArray<string>,
    context: CampaignContext,
): Promise<void> {
    if (messageIds.length === 0) {
        return;
    }
    try {
        await available(context.queue()).cancel(messageIds);
    } catch (error) {
        log.warn("Push campaign unqueue failed", errorAttributes(error));
    }
}

/** Queues `slots` of the campaign `id` at QStash and notes their messages. */
async function queueSlots(
    id: string,
    slots: ReadonlyArray<number>,
    context: CampaignContext,
): Promise<void> {
    if (slots.length === 0) {
        return;
    }
    const queue = available(context.queue());
    let messageIds: ReadonlyArray<string>;
    try {
        messageIds = await queue.publish(slots.map((slot) => ({ id, slot })));
    } catch (error) {
        log.error("Push campaign queue failed", errorAttributes(error));
        throw new ApiError(
            "service_unavailable",
            "the notification could not be queued; try again later",
        );
    }
    let status: string | undefined;
    try {
        [status] = await run(context, queuedScript, [
            id,
            ...slots.flatMap((slot, index) => [slot, messageIds[index] ?? ""]),
        ]);
    } catch (error) {
        // Without a note of them, a cancel could not take them back.
        await dropMessages(messageIds, context);
        throw error;
    }
    if (status === "cancelled") {
        // Cancelled while they were being queued.
        await dropMessages(messageIds, context);
    }
}

/**
 * Stores a campaign and queues every slot of the next 6 days; the daily cron
 * (`armCampaigns`) queues later ones. A local time gets a slot in every time
 * zone there is, not only those with a device today, so a device that
 * registers in a new zone meanwhile gets it as well. When the slots cannot
 * be queued the campaign is cancelled, so trying again never sends twice.
 */
export async function createCampaign(
    input: CreateCampaignInput,
    createdBy: string,
    context: CampaignContext = campaignContext,
): Promise<Campaign> {
    available(context.queue());
    available(context.apns());
    const now = context.now().getTime();
    const { delivery } = input;
    if (
        delivery.mode === "instant" &&
        delivery.at != null &&
        Date.parse(delivery.at) < now
    ) {
        throw new ApiError("invalid_input", "`at` is in the past");
    }
    const zones =
        delivery.mode === "local"
            ? [
                  "UTC",
                  ...Intl.supportedValuesOf("timeZone"),
                  ...(await run(context, unionScript, [], ["zones"])),
              ]
            : [];
    const slots = slotsOf(delivery, zones, now).map(({ at }) => at);
    if (slots.length === 0) {
        throw new ApiError(
            "invalid_input",
            "`localTime` has passed in every time zone",
        );
    }
    const definition: CampaignDefinition = {
        ...input,
        id: randomUUID(),
        createdBy,
        createdAt: now,
    };
    await run(context, createScript, [
        definition.id,
        JSON.stringify(campaignDefinitionSchema.parse(definition)),
        ...slots,
    ]);
    try {
        await queueSlots(
            definition.id,
            slots.filter((at) => at <= now + queueHorizonMs),
            context,
        );
    } catch (error) {
        await cancelCampaign(definition.id, context);
        throw error;
    }
    return requireCampaign(definition.id, context);
}

/**
 * Cancels a campaign: no slot starts any more, one that is being sent stops
 * at its next batch, and its QStash messages are deleted. Cancelling again
 * is harmless. One that was already sent stays `sent`.
 */
export async function cancelCampaign(
    id: string,
    context: CampaignContext = campaignContext,
): Promise<Campaign> {
    const [, ...messageIds] = await run(context, cancelScript, [id]);
    await dropMessages(messageIds, context);
    return requireCampaign(id, context);
}

/**
 * The daily cron: queues every slot that has come within 6 days, and again
 * every slot whose moment passed without it being finished, such as when
 * QStash gave up. One campaign's failure does not stop the others.
 */
export async function armCampaigns(
    context: CampaignContext = campaignContext,
): Promise<{ queued: number; failed: number }> {
    const now = context.now().getTime();
    let queued = 0;
    let failed = 0;
    for (const id of await run(context, unionScript, [], ["notifications:open"])) {
        try {
            const campaign = await requireCampaign(id, context);
            const due = campaign.slots
                .filter(({ at, state }) =>
                    state === "pending"
                        ? at <= now + queueHorizonMs
                        : state === "queued" && at < now - overdueAfterMs,
                )
                .map(({ at }) => at);
            await queueSlots(id, due, context);
            queued += due.length;
        } catch (error) {
            log.error("Push campaign arm failed", errorAttributes(error));
            failed += 1;
        }
    }
    return { queued, failed };
}

/** The devices a slot may go to: the sets that hold them, and what each must match. */
type Recipients = {
    sets: ReadonlyArray<string>;
    topics: ReadonlyArray<string>;
    networks: ReadonlyArray<string>;
    locales: ReadonlyArray<string>;
    zones: ReadonlyArray<string>;
};

/** Whom `slot` of `campaign` goes to, or `null` when no device is in its zones. */
async function recipientsOf(
    { audience, delivery, createdAt }: CampaignDefinition,
    slot: number,
    context: CampaignContext,
): Promise<Recipients | null> {
    const filters = {
        topics: audience.kind === "filtered" ? (audience.topics ?? []) : [],
        networks: audience.kind === "filtered" ? (audience.networks ?? []) : [],
        locales: audience.kind === "filtered" ? (audience.locales ?? []) : [],
    };
    if (delivery.mode === "local") {
        const zones = knownZones(await run(context, unionScript, [], ["zones"]));
        const slotZones = zones.filter(
            (zone) => slotOfZone(delivery, zone, createdAt) === slot,
        );
        return slotZones.length === 0
            ? null
            : {
                  ...filters,
                  sets: slotZones.map((zone) => `tz:${zone}`),
                  zones: slotZones,
              };
    }
    return {
        ...filters,
        sets:
            filters.topics.length > 0
                ? filters.topics.map((topic) => `topic:${topic}`)
                : apnsEnvironmentSchema.options.map((name) => `devices:${name}`),
        zones: [],
    };
}

type Claimed = {
    token: string;
    environment: ApnsEnvironment;
    locale: (typeof locales)[number];
};

const claimedSchema = z.object({
    token: z.string(),
    environment: apnsEnvironmentSchema,
    locale: z.enum(locales),
});

/** Claims those of `tokens` to send to, or `null` once the campaign stopped. */
async function claim(
    id: string,
    recipients: Recipients,
    tokens: ReadonlyArray<string>,
    context: CampaignContext,
): Promise<ReadonlyArray<Claimed> | null> {
    const [outcome, ...fields] = await run(context, claimScript, [
        id,
        sentKeptSeconds,
        recipients.topics.join(","),
        recipients.networks.join(","),
        recipients.locales.join(","),
        recipients.zones.join(","),
        ...tokens,
    ]);
    if (outcome !== "claimed") {
        return null;
    }
    const claimed: Array<Claimed> = [];
    for (let index = 0; index < fields.length; index += 3) {
        claimed.push(
            claimedSchema.parse({
                token: fields[index],
                environment: fields[index + 1],
                locale: fields[index + 2],
            }),
        );
    }
    return claimed;
}

/** The push of `campaign` for one device: the app's contract (docs/push.md#the-payload). */
export function campaignNotification(
    { id, content, link }: CampaignDefinition,
    { token, environment, locale }: Claimed,
    now: number,
): ApnsNotification {
    const { title, body } = content[locale] ?? content.en;
    return {
        deviceToken: token,
        environment,
        payload: {
            aps: { alert: { title, body }, sound: "default" },
            link,
            notificationId: id,
        },
        collapseId: id,
        expiresAt: new Date(now + expiresAfterMs),
    };
}

/** What a delivery of a slot came to. */
export type SlotOutcome = "sent" | "done" | "cancelled" | "missing";

/**
 * Sends one slot, when QStash calls for it. It reads the devices as they are
 * now and claims each in `notification:{id}:sent` before it sends, so a
 * retry or a second delivery passes over it. Only a push APNs certainly did
 * not take is given back and tried again: this then throws
 * `service_unavailable` for QStash to retry, until the `lastAttempt`, which
 * counts it as failed. A push that may have arrived is never sent again.
 */
export async function sendSlot(
    { id, slot, lastAttempt }: { id: string; slot: number; lastAttempt: boolean },
    context: CampaignContext = campaignContext,
): Promise<SlotOutcome> {
    const apns = available(context.apns());
    const [begun, json] = await run(context, beginScript, [id, slot]);
    if (begun !== "started") {
        return begun === "done" || begun === "cancelled" ? begun : "missing";
    }
    const definition = parseDefinition(json);
    const recipients = await recipientsOf(definition, slot, context);
    const tokens =
        recipients == null
            ? []
            : await run(context, unionScript, [], recipients.sets);
    let retry = false;
    for (
        let start = 0;
        recipients != null && start < tokens.length;
        start += batchSize
    ) {
        const claimed = await claim(
            id,
            recipients,
            tokens.slice(start, start + batchSize),
            context,
        );
        if (claimed == null) {
            return "cancelled";
        }
        if (claimed.length === 0) {
            continue;
        }
        const now = context.now().getTime();
        const results = await apns.sendAll(
            claimed.map((device) => campaignNotification(definition, device, now)),
        );
        const released = lastAttempt
            ? []
            : claimed.filter((_, index) => {
                  const result = results[index];
                  return result?.outcome === "failed" && result.retryable;
              });
        const sent = results.filter(({ outcome }) => outcome === "sent").length;
        await run(context, recordScript, [
            id,
            sent,
            claimed.length - sent - released.length,
            ...released.map(({ token }) => token),
        ]);
        retry ||= released.length > 0;
    }
    if (retry) {
        throw new ApiError(
            "service_unavailable",
            "APNs did not take every push; try this slot again",
        );
    }
    await run(context, finishScript, [id, slot]);
    return "sent";
}

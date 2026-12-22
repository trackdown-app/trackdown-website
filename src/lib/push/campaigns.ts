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
    AudienceCount,
    Campaign,
    CampaignAudience,
    CampaignDefinition,
    CampaignSlot,
    CreateCampaignInput,
    TestNotificationInput,
    TestNotificationResult,
} from "@/lib/push/campaign-schemas";
import {
    beginScript,
    cancelScript,
    claimScript,
    countScript,
    createScript,
    environmentScript,
    finishScript,
    listScript,
    queuedScript,
    readScript,
    recordScript,
    releaseScript,
    unionScript,
} from "@/lib/push/campaign-scripts";
import { keptSlotOfZone, slotsOf, zoneSlotsOf } from "@/lib/push/campaign-slots";
import type { ZoneSlots } from "@/lib/push/campaign-slots";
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

/**
 * How long a run holds its slot: longer than Vercel's Hobby plan lets a
 * function run (300 s), and shorter than QStash's last wait, so a retry
 * still gets a slot whose run died.
 */
export const slotLeaseMs = 6 * 60 * 1000;

/** Devices claimed, sent to and counted together. A crash loses at most one batch. */
const batchSize = 200;

/** Devices counted in one script; Redis serves nobody else while it runs. */
export const countBatchSize = 1000;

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
    if (value === "done" || value === "missed") {
        return value;
    }
    return value.startsWith("queued:") ? "queued" : "pending";
}

/** How many campaigns the list holds, besides any older one still open. */
export const listedCampaigns = 50;

/** The number of values `append` (`campaign-scripts.ts`) puts before the slots. */
const campaignHeadLength = 5;

/** One campaign as `append` answers it: `campaignHeadLength` values, then its slots. */
function parseCampaign([
    status,
    definition,
    sent,
    failed,
    ,
    ...fields
]: ReadonlyArray<string>): Campaign {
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

/** The campaign `id`, or `null` when there is none. */
export async function getCampaign(
    id: string,
    context: CampaignContext = campaignContext,
): Promise<Campaign | null> {
    const reply = await run(context, readScript, [id]);
    return reply.length === 0 ? null : parseCampaign(reply);
}

/**
 * The newest `listedCampaigns` campaigns and every older one still open,
 * newest first. One that no longer parses is left out and logged, so it
 * cannot hide the rest.
 */
export async function listCampaigns(
    context: CampaignContext = campaignContext,
): Promise<ReadonlyArray<Campaign>> {
    const reply = await run(context, listScript, [listedCampaigns]);
    const campaigns: Array<Campaign> = [];
    let start = 0;
    while (start < reply.length) {
        const end =
            start +
            campaignHeadLength +
            Number(reply[start + campaignHeadLength - 1]);
        try {
            campaigns.push(parseCampaign(reply.slice(start, end)));
        } catch (error) {
            log.error("Push campaign store failed", errorAttributes(error));
        }
        start = end;
    }
    return campaigns.sort((a, b) => b.createdAt - a.createdAt);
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

/**
 * Queues `slots` of the campaign `id` at QStash and notes their messages,
 * which also makes a draft `scheduled`, even without a slot to queue yet.
 */
async function queueSlots(
    id: string,
    slots: ReadonlyArray<number>,
    context: CampaignContext,
): Promise<void> {
    const queue = available(context.queue());
    let messageIds: ReadonlyArray<string> = [];
    try {
        if (slots.length > 0) {
            messageIds = await queue.publish(slots.map((slot) => ({ id, slot })));
        }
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
 * registers in a new zone meanwhile gets it as well. The campaign is a
 * `draft`, which nothing sends, until its slots are queued. So when this
 * fails, trying again never sends twice, even if Redis is what failed.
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
    const zoneSlots =
        delivery.mode === "local" ? zoneSlotsOf(delivery, zones, now) : {};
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
        JSON.stringify(zoneSlots),
        now,
        ...slots,
    ]);
    try {
        await queueSlots(
            definition.id,
            slots.filter((at) => at <= now + queueHorizonMs),
            context,
        );
    } catch (error) {
        try {
            await cancelCampaign(definition.id, context);
        } catch {
            // Redis is down (logged): it stays a draft.
        }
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

/** Whether `slot` should have been finished by `now`. */
function isOverdue(slot: number, now: number): boolean {
    return slot < now - overdueAfterMs;
}

/** Gives up on a slot whose local time is over: a late push could come at night. */
async function missSlot(
    id: string,
    slot: number,
    context: CampaignContext,
): Promise<void> {
    log.warn("Push campaign slot missed");
    await run(context, finishScript, [id, slot, "missed"]);
}

/**
 * The daily cron: queues every slot that has come within 6 days, and again
 * every instant slot whose moment passed without it being finished, such as
 * when QStash gave up. A local time that is over is `missed` instead. One
 * campaign's failure does not stop the others.
 */
export async function armCampaigns(
    context: CampaignContext = campaignContext,
): Promise<{ queued: number; missed: number; failed: number }> {
    const now = context.now().getTime();
    let queued = 0;
    let missed = 0;
    let failed = 0;
    for (const id of await run(context, unionScript, [], ["notifications:open"])) {
        try {
            const campaign = await requireCampaign(id, context);
            const due: Array<number> = [];
            for (const { at, state } of campaign.slots) {
                if (state === "done" || state === "missed") {
                    continue;
                }
                if (isOverdue(at, now) && campaign.delivery.mode === "local") {
                    await missSlot(id, at, context);
                    missed += 1;
                } else if (
                    isOverdue(at, now) ||
                    (state === "pending" && at <= now + queueHorizonMs)
                ) {
                    due.push(at);
                }
            }
            if (due.length > 0) {
                await queueSlots(id, due, context);
                queued += due.length;
            }
        } catch (error) {
            log.error("Push campaign arm failed", errorAttributes(error));
            failed += 1;
        }
    }
    return { queued, missed, failed };
}

/** What a device must match for an audience; an empty list is any. */
type AudienceFilters = {
    topics: ReadonlyArray<string>;
    networks: ReadonlyArray<string>;
    locales: ReadonlyArray<string>;
};

function audienceFilters(audience: CampaignAudience): AudienceFilters {
    return audience.kind === "everyone"
        ? { topics: [], networks: [], locales: [] }
        : {
              topics: audience.topics ?? [],
              networks: audience.networks ?? [],
              locales: audience.locales ?? [],
          };
}

/** The sets that hold every device `filters` may match, in any time zone. */
function audienceSets({ topics }: AudienceFilters): ReadonlyArray<string> {
    return topics.length > 0
        ? topics.map((topic) => `topic:${topic}`)
        : apnsEnvironmentSchema.options.map((name) => `devices:${name}`);
}

/**
 * How many devices `audience` has right now, by time zone. The same match as
 * a slot's claim, so it counts exactly who would get the campaign.
 */
export async function countAudience(
    audience: CampaignAudience,
    context: CampaignContext = campaignContext,
): Promise<AudienceCount> {
    const filters = audienceFilters(audience);
    const tokens = await run(context, unionScript, [], audienceSets(filters));
    const counts = new Map<string, number>();
    for (let start = 0; start < tokens.length; start += countBatchSize) {
        const reply = await run(context, countScript, [
            filters.topics.join(","),
            filters.networks.join(","),
            filters.locales.join(","),
            ...tokens.slice(start, start + countBatchSize),
        ]);
        for (let index = 0; index + 1 < reply.length; index += 2) {
            const zone = reply[index] ?? "";
            counts.set(zone, (counts.get(zone) ?? 0) + Number(reply[index + 1]));
        }
    }
    const zones = [...counts].map(([zone, devices]) => ({ zone, devices }));
    return {
        total: zones.reduce((sum, { devices }) => sum + devices, 0),
        zones: zones.sort((a, b) => a.zone.localeCompare(b.zone, "en")),
    };
}

/** The devices a slot may go to: the sets that hold them, and what each must match. */
type Recipients = AudienceFilters & {
    sets: ReadonlyArray<string>;
    zones: ReadonlyArray<string>;
};

/** Whom `slot` of `campaign` goes to, or `null` when no device is in its zones. */
async function recipientsOf(
    { audience, delivery, createdAt }: CampaignDefinition,
    zoneSlots: ZoneSlots,
    slot: number,
    context: CampaignContext,
): Promise<Recipients | null> {
    const filters = audienceFilters(audience);
    if (delivery.mode === "local") {
        const zones = await run(context, unionScript, [], ["zones"]);
        const slotZones = zones.filter(
            (zone) => keptSlotOfZone(zoneSlots, delivery, zone, createdAt) === slot,
        );
        return slotZones.length === 0
            ? null
            : {
                  ...filters,
                  sets: slotZones.map((zone) => `tz:${zone}`),
                  zones: slotZones,
              };
    }
    return { ...filters, sets: audienceSets(filters), zones: [] };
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

const zoneSlotsSchema = z.record(z.string(), z.number().nullable());

/** Claims those of `tokens` to send to, or `null` once the campaign stopped. */
async function claim(
    id: string,
    claimId: string,
    recipients: Recipients,
    tokens: ReadonlyArray<string>,
    context: CampaignContext,
): Promise<ReadonlyArray<Claimed> | null> {
    const [outcome, ...fields] = await run(context, claimScript, [
        id,
        claimId,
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
    { id, content, link }: Pick<CampaignDefinition, "id" | "content" | "link">,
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

/**
 * Sends one device what a campaign with this text and link would send it. A
 * token the store knows goes to the environment it registered with, whatever
 * `environment` says: the wrong one answers `BadDeviceToken`, which would
 * drop a good device from the store. Nothing is kept or counted.
 */
export async function sendTestNotification(
    { deviceToken, environment, locale, content, link }: TestNotificationInput,
    context: CampaignContext = campaignContext,
): Promise<TestNotificationResult> {
    const apns = available(context.apns());
    const token = deviceToken.toLowerCase();
    const [registered] = await run(context, environmentScript, [token]);
    const known = apnsEnvironmentSchema.safeParse(registered);
    const [result] = await apns.sendAll([
        campaignNotification(
            { id: randomUUID(), content, link },
            {
                token,
                environment: known.success ? known.data : environment,
                locale,
            },
            context.now().getTime(),
        ),
    ]);
    if (result == null) {
        return { outcome: "failed", reason: "NoAnswer" };
    }
    return result.outcome === "sent"
        ? { outcome: "sent" }
        : { outcome: result.outcome, reason: result.reason };
}

/** What a delivery of a slot came to. */
export type SlotOutcome = "sent" | "done" | "cancelled" | "missing" | "missed";

/**
 * Sends one slot, when QStash calls for it. It leases the slot, so a second
 * delivery meanwhile throws `service_unavailable` for QStash to come back
 * later. A local time that is long over is `missed`, not sent.
 */
export async function sendSlot(
    { id, slot, lastAttempt }: { id: string; slot: number; lastAttempt: boolean },
    context: CampaignContext = campaignContext,
): Promise<SlotOutcome> {
    const apns = available(context.apns());
    const now = context.now().getTime();
    const runId = randomUUID();
    const [begun, definitionJson, zonesJson] = await run(context, beginScript, [
        id,
        slot,
        runId,
        now,
        now + slotLeaseMs,
    ]);
    if (begun === "busy") {
        throw new ApiError(
            "service_unavailable",
            "this slot is being sent, or its notification is still being made",
        );
    }
    if (begun !== "started") {
        return begun === "done" || begun === "cancelled" ? begun : "missing";
    }
    try {
        const definition = parseDefinition(definitionJson);
        if (definition.delivery.mode === "local" && isOverdue(slot, now)) {
            await missSlot(id, slot, context);
            return "missed";
        }
        return await sendLeasedSlot(
            {
                definition,
                zoneSlots: zoneSlotsSchema.parse(JSON.parse(zonesJson ?? "{}")),
                slot,
                runId,
                lastAttempt,
            },
            apns,
            context,
        );
    } catch (error) {
        try {
            await run(context, releaseScript, [id, slot, runId]);
        } catch {
            // Logged; the lease ends on its own.
        }
        throw error;
    }
}

/**
 * Sends a slot this run has leased. It reads the devices as they are now and
 * claims each in `notification:{id}:sent` before it sends, so a retry passes
 * over it. Only a push APNs certainly did not take is given back and tried
 * again: this then throws `service_unavailable` for QStash to retry, until
 * the `lastAttempt`, which counts it as failed. A push that may have arrived
 * is never sent again.
 */
async function sendLeasedSlot(
    {
        definition,
        zoneSlots,
        slot,
        runId,
        lastAttempt,
    }: {
        definition: CampaignDefinition;
        zoneSlots: ZoneSlots;
        slot: number;
        runId: string;
        lastAttempt: boolean;
    },
    apns: Pick<ApnsClient, "sendAll">,
    context: CampaignContext,
): Promise<SlotOutcome> {
    const { id } = definition;
    const recipients = await recipientsOf(definition, zoneSlots, slot, context);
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
        const claimId = `${runId}:${start}`;
        const claimed = await claim(
            id,
            claimId,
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
            slot,
            claimId,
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
    await run(context, finishScript, [id, slot, "done"]);
    return "sent";
}

// Marks this module server-only: it reads the QStash token and signing keys.
import "@tanstack/react-start/server-only";
import { Client, Receiver } from "@upstash/qstash";
import { absoluteUrl } from "@/lib/site-origin";
import { z } from "@/lib/zod";

// Upstash QStash calls the site back at a slot's moment
// (docs/push.md#scheduling): Vercel's Hobby plan has only a daily cron.

/** How often QStash tries a slot again: after 12 s, 2.5 minutes and 30 minutes. */
export const slotRetries = 3;

/** One slot to deliver at `at` (ms), or right away when that has passed. */
export type SlotMessage = { id: string; slot: number };

/** What the campaigns need from QStash; a test keeps the messages in memory. */
export type SlotQueue = {
    /** Queues every message in one call; answers their ids in the same order. */
    publish(messages: ReadonlyArray<SlotMessage>): Promise<ReadonlyArray<string>>;
    /** Deletes messages not delivered yet; an id already gone is ignored. */
    cancel(messageIds: ReadonlyArray<string>): Promise<void>;
};

/** A non-empty environment variable, or `null`. */
function variable(name: string): string | null {
    const value = process.env[name]?.trim();
    return value == null || value === "" ? null : value;
}

/** Where QStash sends a slot: always the public site, which it signs for. */
export function slotUrl({ id, slot }: SlotMessage): string {
    return absoluteUrl(`/api/internal/notifications/${id}/send?slot=${slot}`);
}

const publishedSchema = z.array(z.object({ messageId: z.string().min(1) }));

/** The queue of `QSTASH_TOKEN` (and `QSTASH_URL`), or `null` while it is unset. */
export function slotQueueFromEnv(): SlotQueue | null {
    const token = variable("QSTASH_TOKEN");
    if (token == null) {
        return null;
    }
    const baseUrl = variable("QSTASH_URL");
    const client = new Client({
        token,
        ...(baseUrl == null ? {} : { baseUrl }),
        enableTelemetry: false,
    });
    return {
        async publish(messages) {
            const published = publishedSchema.parse(
                await client.batch(
                    messages.map((message) => ({
                        url: slotUrl(message),
                        method: "POST",
                        // A moment in the past is delivered right away.
                        notBefore: Math.ceil(message.slot / 1000),
                        retries: slotRetries,
                        // The same slot queued twice within ten minutes, such
                        // as by a retried call, stays one message.
                        deduplicationId: `${message.id}-${message.slot}`,
                    })),
                ),
            );
            if (published.length !== messages.length) {
                throw new Error("QStash answered another number of messages");
            }
            return published.map(({ messageId }) => messageId);
        },
        async cancel(messageIds) {
            await client.messages.cancel([...messageIds]);
        },
    };
}

/**
 * Whether QStash signed this delivery for this URL, with
 * `QSTASH_CURRENT_SIGNING_KEY` or, while keys rotate,
 * `QSTASH_NEXT_SIGNING_KEY`. Always `false` while either is unset.
 */
export async function qstashSigned(
    request: Request,
    body: string,
): Promise<boolean> {
    const currentSigningKey = variable("QSTASH_CURRENT_SIGNING_KEY");
    const nextSigningKey = variable("QSTASH_NEXT_SIGNING_KEY");
    const signature = request.headers.get("Upstash-Signature");
    if (currentSigningKey == null || nextSigningKey == null || signature == null) {
        return false;
    }
    const { pathname, search } = new URL(request.url);
    try {
        // `devMode: false`: QSTASH_DEV must never swap in the public dev keys.
        return await new Receiver({
            currentSigningKey,
            nextSigningKey,
            devMode: false,
        }).verify({
            signature,
            body,
            url: absoluteUrl(`${pathname}${search}`),
            clockTolerance: 5,
        });
    } catch {
        return false;
    }
}

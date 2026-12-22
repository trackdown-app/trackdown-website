import { createHash, createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    armHandler,
    armHandlers,
    sendSlotHandler,
} from "@/lib/push/campaign-handlers";
import { createCampaign } from "@/lib/push/campaigns";
import type { CampaignContext } from "@/lib/push/campaigns";
import { registerDevice } from "@/lib/push/devices";
import { slotQueueFromEnv, slotUrl } from "@/lib/push/qstash";
import { z } from "@/lib/zod";
import { LuaDeviceRedis } from "@/test/lua-device-redis";

const start = new Date("2026-12-24T08:00:00.000Z");
const slot = start.getTime();
const signingKey = "sig_current";

let retryable: boolean;
let context: CampaignContext;

beforeEach(() => {
    vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", signingKey);
    vi.stubEnv("QSTASH_NEXT_SIGNING_KEY", "sig_next");
    vi.stubEnv("CRON_SECRET", "cron-secret");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const redis = new LuaDeviceRedis();
    retryable = false;
    context = {
        redis: () => redis,
        now: () => start,
        queue: () => ({
            publish: (messages) => Promise.resolve(messages.map(() => "msg-1")),
            cancel: () => Promise.resolve(),
        }),
        apns: () => ({
            sendAll: (notifications) =>
                Promise.resolve(
                    notifications.map(() =>
                        retryable
                            ? {
                                  outcome: "failed",
                                  status: 503,
                                  reason: "ServiceUnavailable",
                                  retryable,
                              }
                            : { outcome: "sent", apnsId: null },
                    ),
                ),
        }),
    };
});

function base64url(value: string): string {
    return Buffer.from(value).toString("base64url");
}

/** A signature as QStash makes one: a JWT over the URL and the body's hash. */
function signature(url: string, key = signingKey): string {
    const seconds = Math.floor(Date.now() / 1000);
    const unsigned = `${base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${base64url(
        JSON.stringify({
            iss: "Upstash",
            sub: url,
            iat: seconds,
            nbf: seconds,
            exp: seconds + 300,
            jti: "jwt_1",
            body: createHash("sha256").update("").digest("base64url"),
        }),
    )}`;
    return `${unsigned}.${createHmac("sha256", key).update(unsigned).digest("base64url")}`;
}

function call(
    id: string,
    {
        headers = {},
        url = slotUrl({ id, slot }),
    }: {
        headers?: Record<string, string>;
        url?: string;
    } = {},
): Promise<Response> {
    return sendSlotHandler(
        {
            request: new Request(url, {
                method: "POST",
                headers: {
                    "Upstash-Signature": signature(slotUrl({ id, slot })),
                    ...headers,
                },
            }),
            params: { id },
        },
        context,
    );
}

async function campaignId(): Promise<string> {
    await registerDevice(
        {
            deviceToken: "a".repeat(64),
            environment: "production",
            locale: "nl",
            timeZone: "Europe/Amsterdam",
            network: "nl",
            topics: ["news"],
        },
        context,
    );
    const { id } = await createCampaign(
        {
            content: { en: { title: "Hello", body: "World" } },
            audience: { kind: "everyone" },
            link: "/",
            delivery: { mode: "instant" },
        },
        "bram",
        context,
    );
    return id;
}

describe("POST /api/internal/notifications/{id}/send", () => {
    it("sends the slot QStash signed for, on any host it is served from", async () => {
        const id = await campaignId();

        const response = await call(id, {
            url: `http://localhost:3000/api/internal/notifications/${id}/send?slot=${slot}`,
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ outcome: "sent" });
        expect(await (await call(id)).json()).toEqual({ outcome: "done" });
    });

    it("refuses no signature, another key's and another slot's", async () => {
        const id = await campaignId();
        const url = slotUrl({ id, slot });

        for (const response of [
            await call(id, { headers: { "Upstash-Signature": "" } }),
            await call(id, {
                headers: { "Upstash-Signature": signature(url, "sig_other") },
            }),
            await call(id, { url: slotUrl({ id, slot: slot + 1 }) }),
        ]) {
            expect(response.status).toBe(401);
        }
    });

    it("takes the next signing key, and refuses all while the keys are unset", async () => {
        const id = await campaignId();
        const headers = {
            "Upstash-Signature": signature(slotUrl({ id, slot }), "sig_next"),
        };

        expect((await call(id, { headers })).status).toBe(200);
        vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", "");
        expect((await call(id, { headers })).status).toBe(401);
    });

    it("answers 503 for QStash to retry, and gives up on the last attempt", async () => {
        const id = await campaignId();
        retryable = true;

        expect((await call(id)).status).toBe(503);
        expect(
            (await call(id, { headers: { "Upstash-Retried": "2" } })).status,
        ).toBe(503);
        const last = await call(id, { headers: { "Upstash-Retried": "3" } });

        expect(last.status).toBe(200);
    });

    it("answers 200 for a campaign that is gone, so QStash stops", async () => {
        const response = await call(crypto.randomUUID());

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ outcome: "missing" });
    });
});

describe("GET /api/internal/notifications/arm", () => {
    function arm(authorization?: string): Promise<Response> {
        return armHandler(
            {
                request: new Request(
                    "https://www.trackdown.nl/api/internal/notifications/arm",
                    authorization == null
                        ? {}
                        : { headers: { Authorization: authorization } },
                ),
                params: {},
            },
            context,
        );
    }

    it("runs with the cron secret only", async () => {
        expect((await arm("Bearer cron-secret")).status).toBe(200);
        expect((await arm("Bearer other")).status).toBe(401);
        expect((await arm()).status).toBe(401);
    });

    it("refuses everyone while the secret is unset", async () => {
        vi.stubEnv("CRON_SECRET", "");

        expect((await arm("Bearer ")).status).toBe(401);
        expect((await arm("Bearer undefined")).status).toBe(401);
    });

    it("answers 405 for another method", async () => {
        const response = await armHandlers.ANY({
            request: new Request("https://www.trackdown.nl/", { method: "POST" }),
            params: {},
        });

        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("GET");
    });
});

describe("slotQueueFromEnv", () => {
    it("is null without a token, as on Preview", () => {
        vi.stubEnv("QSTASH_TOKEN", "");

        expect(slotQueueFromEnv()).toBeNull();
    });

    it("publishes every slot in one batch, at its moment", async () => {
        vi.stubEnv("QSTASH_TOKEN", "token");
        vi.stubEnv("QSTASH_URL", "https://qstash.example.test");
        const fetch = vi.fn((_url: unknown, _init?: RequestInit) =>
            Promise.resolve(
                Response.json([{ messageId: "msg-1" }, { messageId: "msg-2" }]),
            ),
        );
        vi.stubGlobal("fetch", fetch);

        const ids = await slotQueueFromEnv()?.publish([
            { id: "one", slot },
            { id: "one", slot: slot + 1500 },
        ]);

        expect(ids).toEqual(["msg-1", "msg-2"]);
        expect(fetch).toHaveBeenCalledTimes(1);
        const [url, init] = fetch.mock.calls[0] ?? [];
        expect(String(url)).toBe("https://qstash.example.test/v2/batch");
        const body = z
            .array(
                z.object({
                    destination: z.string(),
                    headers: z.record(z.string(), z.string()),
                }),
            )
            .parse(JSON.parse(typeof init?.body === "string" ? init.body : "[]"));
        expect(body.map(({ destination }) => destination)).toEqual([
            slotUrl({ id: "one", slot }),
            slotUrl({ id: "one", slot: slot + 1500 }),
        ]);
        const headers = new Headers(body[1]?.headers);
        // Rounded up, so a slot never starts before its moment.
        expect(headers.get("Upstash-Not-Before")).toBe(String(slot / 1000 + 2));
        expect(headers.get("Upstash-Retries")).toBe("3");
        expect(headers.get("Upstash-Deduplication-Id")).toBe(`one-${slot + 1500}`);
        expect(headers.get("Upstash-Method")).toBe("POST");
    });
});

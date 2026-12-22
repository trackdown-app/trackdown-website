import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    adminNotificationsHandlers,
    tokenCreator,
} from "@/lib/admin/admin-notifications-api";
import { createSession } from "@/lib/admin/admin-session";
import { requireAdminUser } from "@/lib/admin/admin-status";
import { MemorySessionStore } from "@/lib/admin/session-store";
import type { ApnsNotification } from "@/lib/push/apns";
import type { CampaignContext } from "@/lib/push/campaigns";
import { z } from "@/lib/zod";
import { LuaDeviceRedis } from "@/test/lua-device-redis";

const site = "https://www.trackdown.nl";
const token = "t".repeat(48);
const campaign = {
    content: { en: { title: "Hello", body: "A new network" } },
    audience: { kind: "everyone" },
    link: "/ret",
    delivery: { mode: "instant" },
};
const madeSchema = z.object({ id: z.uuid(), createdBy: z.string() });

let nextIp = 0;
let store: MemorySessionStore;
let pushes: Array<ApnsNotification>;
let context: CampaignContext;
let handlers: ReturnType<typeof adminNotificationsHandlers>;

beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("TRACKDOWN_ADMIN_TOKEN", token);
    vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_IDS", "42");
    store = new MemorySessionStore();
    pushes = [];
    const redis = new LuaDeviceRedis();
    context = {
        redis: () => redis,
        queue: () => ({
            publish: (messages) =>
                Promise.resolve(messages.map(({ slot }) => `msg-${slot}`)),
            cancel: () => Promise.resolve(),
        }),
        apns: () => ({
            sendAll: (notifications) => {
                pushes.push(...notifications);
                return Promise.resolve(
                    notifications.map(() => ({ outcome: "sent", apnsId: null })),
                );
            },
        }),
        now: () => new Date("2026-12-24T08:00:00.000Z"),
    };
    handlers = adminNotificationsHandlers(context, () => ({ store }));
});

/** A call with the admin token, from an IP no other call here uses. */
function call(
    method: string,
    body?: unknown,
    headers: Record<string, string> = { Authorization: `Bearer ${token}` },
): Request {
    nextIp += 1;
    return new Request(`${site}/api/admin/notifications`, {
        method,
        headers: { ...headers, "x-real-ip": `10.2.0.${nextIp}` },
        ...(body == null ? {} : { body: JSON.stringify(body) }),
    });
}

async function make(request = call("POST", campaign)) {
    const response = await handlers.collection.POST({ request, params: {} });
    expect(response.status).toBe(200);
    return madeSchema.parse(await response.json());
}

describe("/api/admin/notifications", () => {
    it("makes a campaign, lists it and cancels it", async () => {
        const { id, createdBy } = await make();
        expect(createdBy).toBe(tokenCreator);

        const list = await handlers.collection.GET({
            request: call("GET"),
            params: {},
        });
        expect(list.headers.get("Cache-Control")).toBe("no-store");
        expect(await list.json()).toMatchObject({
            notifications: [{ id, status: "scheduled", ...campaign }],
        });

        const cancelled = await handlers.one.DELETE({
            request: call("DELETE"),
            params: { id },
        });
        expect(cancelled.status).toBe(200);
        expect(await cancelled.json()).toMatchObject({ id, status: "cancelled" });
    });

    it("names the signed-in admin who made it", async () => {
        const session = await createSession(store, {
            githubId: 42,
            login: "octo",
            dev: false,
        });

        const { createdBy } = await make(
            call("POST", campaign, { Cookie: `__Host-trackdown-admin=${session}` }),
        );

        expect(createdBy).toBe("octo");
    });

    it("refuses everything without a credential", async () => {
        for (const [handler, method] of [
            [handlers.collection.GET, "GET"],
            [handlers.collection.POST, "POST"],
            [handlers.one.DELETE, "DELETE"],
            [handlers.test.POST, "POST"],
        ] as const) {
            const response = await handler({
                request: call(method, undefined, {}),
                params: {},
            });
            expect(response.status).toBe(401);
        }
    });

    it("answers 400, 404, 405 and 503 in the API's error format", async () => {
        const answers = [
            [
                handlers.collection.POST({
                    request: call("POST", { ...campaign, link: "//evil.example" }),
                    params: {},
                }),
                400,
            ],
            [
                handlers.one.DELETE({
                    request: call("DELETE"),
                    params: { id: "nonsense" },
                }),
                400,
            ],
            [
                handlers.one.DELETE({
                    request: call("DELETE"),
                    params: { id: crypto.randomUUID() },
                }),
                404,
            ],
            [handlers.collection.ANY({ request: call("PUT"), params: {} }), 405],
            [
                adminNotificationsHandlers(
                    { ...context, redis: () => null },
                    () => ({
                        store,
                    }),
                ).collection.GET({ request: call("GET"), params: {} }),
                503,
            ],
        ] as const;
        for (const [answer, status] of answers) {
            const response = await answer;
            expect(response.status).toBe(status);
            expect(await response.json()).toHaveProperty("error.code");
        }
    });

    it("sends a test to one device token", async () => {
        const response = await handlers.test.POST({
            request: call("POST", {
                deviceToken: "a".repeat(64),
                environment: "development",
                locale: "nl",
                content: campaign.content,
                link: "/ret",
            }),
            params: {},
        });

        expect(await response.json()).toEqual({ outcome: "sent" });
        expect(pushes.map(({ deviceToken }) => deviceToken)).toEqual([
            "a".repeat(64),
        ]);
    });
});

describe("requireAdminUser", () => {
    it("lets only a session of an account on the allowlist through", async () => {
        const session = await createSession(store, {
            githubId: 42,
            login: "octo",
            dev: false,
        });
        const signedIn = call("GET", undefined, {
            Cookie: `__Host-trackdown-admin=${session}`,
        });

        expect(await requireAdminUser(store, signedIn)).toMatchObject({
            login: "octo",
        });
        await expect(
            requireAdminUser(store, call("GET", undefined, {})),
        ).rejects.toMatchObject({ code: "unknown_client" });
        await expect(requireAdminUser(null, signedIn)).rejects.toMatchObject({
            code: "not_found",
        });
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_IDS", "7");
        await expect(requireAdminUser(store, signedIn)).rejects.toMatchObject({
            code: "unknown_client",
        });
    });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    adminGuarded,
    adminMethodNotAllowed,
    adminSessionHandler,
} from "@/lib/admin/admin-api";
import { bearerTokenMatches } from "@/lib/admin/admin-auth";
import { createSession } from "@/lib/admin/admin-session";
import { MemorySessionStore } from "@/lib/admin/session-store";

const site = "https://www.trackdown.nl";
const token = "t".repeat(48);

let nextIp = 0;

/** A call to the admin API from an IP no other call here uses. */
function call(headers: Record<string, string> = {}, method = "GET"): Request {
    nextIp += 1;
    return new Request(`${site}/api/admin/session`, {
        method,
        headers: { ...headers, "x-real-ip": `10.1.0.${nextIp}` },
    });
}

describe("admin API", () => {
    let store: MemorySessionStore;
    let session: ReturnType<typeof adminGuarded>;

    beforeEach(() => {
        vi.stubEnv("VERCEL_ENV", "production");
        vi.stubEnv("TRACKDOWN_ADMIN_TOKEN", token);
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_IDS", "42");
        store = new MemorySessionStore();
        session = adminGuarded(adminSessionHandler, () => ({ store }));
    });

    it("accepts Authorization: Bearer with the admin token", async () => {
        const response = await session({
            request: call({ Authorization: `Bearer ${token}` }),
            params: {},
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ admin: { kind: "token" } });
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    });

    it("refuses a wrong token, another scheme and no credentials with 401", async () => {
        for (const headers of [
            { Authorization: `Bearer ${token}x` },
            { Authorization: `Basic ${token}` },
            { Authorization: "Bearer" },
            {},
        ]) {
            const response = await session({ request: call(headers), params: {} });
            expect(response.status).toBe(401);
            expect(await response.json()).toMatchObject({
                error: { code: "unknown_client" },
            });
            expect(response.headers.get("WWW-Authenticate")).toContain("Bearer");
        }
    });

    it("logs refused calls from one IP once a minute, not each one", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        for (let hit = 0; hit < 3; hit++) {
            const response = await session({
                request: new Request(`${site}/api/admin/session`, {
                    headers: { "x-real-ip": "203.0.113.50" },
                }),
                params: {},
            });
            expect(response.status).toBe(401);
        }
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith("[admin] Admin request refused", {
            "trackdown.refusal_reason": "admin_unauthenticated",
        });
    });

    it("accepts no bearer token at all while TRACKDOWN_ADMIN_TOKEN is unset", async () => {
        vi.stubEnv("TRACKDOWN_ADMIN_TOKEN", undefined);
        expect(bearerTokenMatches("Bearer ")).toBe(false);
        expect(bearerTokenMatches("Bearer undefined")).toBe(false);
        const response = await session({
            request: call({ Authorization: `Bearer ${token}` }),
            params: {},
        });
        expect(response.status).toBe(401);
    });

    it("accepts a signed-in session cookie", async () => {
        const id = await createSession(store, {
            githubId: 42,
            login: "octo",
            dev: false,
        });
        const response = await session({
            request: call({ Cookie: `__Host-trackdown-admin=${id}` }),
            params: {},
        });
        expect(await response.json()).toEqual({
            admin: { kind: "session", githubId: 42, login: "octo", dev: false },
        });
    });

    it("judges a request with a wrong token on the token, not its cookie", async () => {
        const id = await createSession(store, {
            githubId: 42,
            login: "octo",
            dev: false,
        });
        const response = await session({
            request: call({
                Cookie: `__Host-trackdown-admin=${id}`,
                Authorization: "Bearer wrong",
            }),
            params: {},
        });
        expect(response.status).toBe(401);
    });

    it("refuses a browser call from another origin", async () => {
        const response = await session({
            request: call({
                Authorization: `Bearer ${token}`,
                Origin: "https://evil.example",
            }),
            params: {},
        });
        expect(response.status).toBe(403);
    });

    it("is not found without a session store, as on Preview", async () => {
        const off = adminGuarded(adminSessionHandler, () => ({ store: null }));
        const response = await off({
            request: call({ Authorization: `Bearer ${token}` }),
            params: {},
        });
        expect(response.status).toBe(404);
    });

    it("answers 405 for another method, only once the caller is an admin", async () => {
        const notAllowed = adminGuarded(adminMethodNotAllowed("GET"), () => ({
            store,
        }));
        const anonymous = await notAllowed({
            request: call({}, "POST"),
            params: {},
        });
        expect(anonymous.status).toBe(401);
        const admin = await notAllowed({
            request: call({ Authorization: `Bearer ${token}` }, "POST"),
            params: {},
        });
        expect(admin.status).toBe(405);
        expect(admin.headers.get("Allow")).toBe("GET");
    });
});

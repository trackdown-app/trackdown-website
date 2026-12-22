import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminGithubIds } from "@/lib/admin/admin-config";
import {
    createSession,
    readOauthCookie,
    readSessionId,
    sessionCookie,
    sessionTtlSeconds,
    sessionUser,
} from "@/lib/admin/admin-session";
import { MemorySessionStore } from "@/lib/admin/session-store";

const site = "https://www.trackdown.nl";

/** A request to `/admin` on the site, carrying `cookie`. */
function withCookie(cookie: string, url = `${site}/admin`): Request {
    return new Request(url, { headers: { Cookie: cookie } });
}

/** The `name=value` part of a `Set-Cookie` value. */
function cookiePair(setCookie: string): string {
    return setCookie.split(";")[0] ?? "";
}

describe("admin sessions", () => {
    let now: number;
    let store: MemorySessionStore;

    beforeEach(() => {
        vi.stubEnv("VERCEL_ENV", undefined);
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_IDS", "42, 7");
        vi.stubEnv("TRACKDOWN_ADMIN_DEV_LOGIN", undefined);
        now = Date.UTC(2026, 11, 20);
        store = new MemorySessionStore(() => now);
    });

    it("keeps a random ID in an httpOnly, Secure, SameSite=Lax __Host- cookie for seven days", () => {
        const request = new Request(`${site}/admin/auth/callback`);
        const value = sessionCookie(request, "a".repeat(43));
        expect(value).toBe(
            `__Host-trackdown-admin=${"a".repeat(43)}; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax`,
        );
        expect(sessionTtlSeconds).toBe(7 * 24 * 60 * 60);
    });

    it("uses the __Host- cookie on Vercel even when the request URL is http", () => {
        vi.stubEnv("VERCEL_ENV", "production");
        const value = sessionCookie(
            new Request("http://localhost/admin"),
            "a".repeat(43),
        );
        expect(value).toMatch(/^__Host-trackdown-admin=.*; Secure; SameSite=Lax$/);
    });

    it("drops Secure and the prefix only on a local http development server", () => {
        const value = sessionCookie(
            new Request("http://localhost:3000/admin"),
            "a".repeat(43),
        );
        expect(value).toBe(
            `trackdown-admin=${"a".repeat(43)}; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax`,
        );
    });

    it("drops them locally with VERCEL_ENV=development from vercel env pull", () => {
        vi.stubEnv("VERCEL_ENV", "development");
        const value = sessionCookie(
            new Request("http://localhost:3000/admin"),
            "a".repeat(43),
        );
        expect(value).toMatch(/^trackdown-admin=.*; HttpOnly; SameSite=Lax$/);
    });

    it("leaves an allowlist ID out when Number() would round it to another", () => {
        vi.stubEnv(
            "TRACKDOWN_ADMIN_GITHUB_IDS",
            "42, 9007199254740991, 9007199254740993, 12345678901234567, x",
        );
        expect([...adminGithubIds()]).toEqual([42, 9007199254740991]);
    });

    it("stores the session under session:{id} with a seven-day TTL", async () => {
        const set = vi.spyOn(store, "set");
        const id = await createSession(
            store,
            { githubId: 42, login: "octo", dev: false },
            now,
        );
        expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(set).toHaveBeenCalledWith(
            `session:${id}`,
            JSON.stringify({ githubId: 42, login: "octo", createdAt: now }),
            sessionTtlSeconds,
        );
    });

    it("signs in while the session lives and not once it has expired", async () => {
        const id = await createSession(store, {
            githubId: 42,
            login: "octo",
            dev: false,
        });
        const request = withCookie(`__Host-trackdown-admin=${id}`);
        expect(await sessionUser(store, request)).toEqual({
            githubId: 42,
            login: "octo",
            dev: false,
        });

        now += (sessionTtlSeconds - 1) * 1000;
        expect(await sessionUser(store, request)).not.toBeNull();

        now += 1000;
        expect(await sessionUser(store, request)).toBeNull();
    });

    it("revokes a session at once when its ID leaves the allowlist", async () => {
        const id = await createSession(store, {
            githubId: 7,
            login: "removed",
            dev: false,
        });
        const request = withCookie(`__Host-trackdown-admin=${id}`);
        expect(await sessionUser(store, request)).not.toBeNull();

        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_IDS", "42");
        expect(await sessionUser(store, request)).toBeNull();
        // Deleted, so putting the ID back does not bring the session back.
        expect(await store.get(`session:${id}`)).toBeNull();
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_IDS", "42,7");
        expect(await sessionUser(store, request)).toBeNull();
    });

    it("refuses a local development session once the development sign-in is off", async () => {
        vi.stubEnv("TRACKDOWN_ADMIN_DEV_LOGIN", "true");
        const id = await createSession(store, {
            githubId: 0,
            login: "local-dev",
            dev: true,
        });
        const request = withCookie(`__Host-trackdown-admin=${id}`);
        expect(await sessionUser(store, request)).toEqual({
            githubId: 0,
            login: "local-dev",
            dev: true,
        });

        vi.stubEnv("VERCEL_ENV", "production");
        expect(await sessionUser(store, request)).toBeNull();
    });

    it("ignores a cookie that is not a session ID and a session Redis does not have", async () => {
        expect(
            readSessionId(withCookie("__Host-trackdown-admin=../../etc")),
        ).toBeNull();
        expect(
            await sessionUser(
                store,
                withCookie(`__Host-trackdown-admin=${"b".repeat(43)}`),
            ),
        ).toBeNull();
    });

    it("finds the session cookie among the browser's other cookies", async () => {
        const id = await createSession(store, {
            githubId: 42,
            login: "octo",
            dev: false,
        });
        const request = withCookie(
            `trackdown-consent=x; ${cookiePair(sessionCookie(new Request(site), id))}; other=1`,
        );
        expect(readSessionId(request)).toBe(id);
    });

    it("reads the sign-in cookie's state and verifier", () => {
        const state = "s".repeat(43);
        const verifier = "v".repeat(43);
        expect(
            readOauthCookie(
                withCookie(`__Host-trackdown-admin-oauth=${state}.${verifier}`),
            ),
        ).toEqual({ state, codeVerifier: verifier });
        expect(
            readOauthCookie(withCookie(`__Host-trackdown-admin-oauth=${state}`)),
        ).toBeNull();
    });
});

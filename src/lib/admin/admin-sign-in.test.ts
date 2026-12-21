import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sessionUser } from "@/lib/admin/admin-session";
import {
    adminCallback,
    adminLogin,
    adminLogout,
    adminSignInRateLimit,
    callbackUrl,
} from "@/lib/admin/admin-sign-in";
import { MemorySessionStore } from "@/lib/admin/session-store";

const site = "https://www.trackdown.nl";
const tokenEndpoint = "https://github.com/login/oauth/access_token";
const userEndpoint = "https://api.github.com/user";

let nextIp = 0;

/**
 * A request from an IP no other request in this file uses, so the sign-in
 * rate limit (20 a minute per IP) never refuses one of them.
 */
function fresh(url: string, init: RequestInit = {}): Request {
    nextIp += 1;
    const headers = new Headers(init.headers);
    headers.set("x-real-ip", `10.0.${Math.floor(nextIp / 256)}.${nextIp % 256}`);
    return new Request(url, { ...init, headers });
}

/** The `name=value` part of each `Set-Cookie` on `response`. */
function cookies(response: Response): string[] {
    return response.headers.getSetCookie().map((value) => value.split(";")[0] ?? "");
}

function urlOf(input: RequestInfo | URL): string {
    if (input instanceof Request) return input.url;
    if (input instanceof URL) return input.href;
    return input;
}

/** GitHub's token and user endpoints, answering for the account `githubId`. */
function stubGithub(githubId: number) {
    const calls: { url: string; body: string }[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = urlOf(input);
        calls.push({
            url,
            body: input instanceof Request ? await input.text() : "",
        });
        if (url === tokenEndpoint) {
            return Response.json({
                access_token: "gho_test",
                token_type: "bearer",
                scope: "",
            });
        }
        if (url === userEndpoint) {
            return Response.json({ id: githubId, login: "octo" });
        }
        return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    return { fetchMock, calls };
}

/** Starts a sign-in; returns the state GitHub would echo and the browser's cookie. */
async function startSignIn(store: MemorySessionStore) {
    const response = await adminLogin(fresh(`${site}/admin/login`), {
        store,
    });
    const location = new URL(response.headers.get("Location") ?? "");
    return {
        response,
        location,
        state: location.searchParams.get("state") ?? "",
        cookie: cookies(response).join("; "),
    };
}

function callback(state: string, cookie: string, code = "the-code"): Request {
    return fresh(
        `${site}/admin/auth/callback?code=${code}&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: cookie } },
    );
}

describe("admin sign-in", () => {
    let store: MemorySessionStore;

    beforeEach(() => {
        vi.stubEnv("VERCEL_ENV", "production");
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_CLIENT_ID", "client-id");
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_CLIENT_SECRET", "client-secret");
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_IDS", "42");
        vi.stubEnv("TRACKDOWN_ADMIN_DEV_LOGIN", undefined);
        store = new MemorySessionStore();
    });

    it("answers 429 past 20 sign-in requests a minute from one IP", async () => {
        function fromOneIp(): Request {
            return new Request(`${site}/admin/login`, {
                headers: { "x-real-ip": "203.0.113.9" },
            });
        }
        for (let hit = 0; hit < adminSignInRateLimit.limit; hit++) {
            expect((await adminLogin(fromOneIp(), { store })).status).toBe(303);
        }
        const refused = await adminLogin(fromOneIp(), { store });
        expect(refused.status).toBe(429);
        expect(refused.headers.get("Retry-After")).not.toBeNull();
    });

    it("sends the browser to GitHub with state and an S256 PKCE challenge", async () => {
        const { response, location, state, cookie } = await startSignIn(store);
        expect(response.status).toBe(303);
        expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
        expect(location.origin + location.pathname).toBe(
            "https://github.com/login/oauth/authorize",
        );
        expect(location.searchParams.get("client_id")).toBe("client-id");
        expect(location.searchParams.get("redirect_uri")).toBe(
            `${site}/admin/auth/callback`,
        );
        expect(location.searchParams.get("code_challenge_method")).toBe("S256");
        expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
        // The challenge is the verifier the cookie keeps, hashed.
        const verifier = /\.([A-Za-z0-9_-]{43})$/.exec(cookie)?.[1] ?? "";
        expect(location.searchParams.get("code_challenge")).toBe(
            createHash("sha256").update(verifier).digest("base64url"),
        );
        expect(response.headers.getSetCookie()[0]).toMatch(
            /^__Host-trackdown-admin-oauth=.+; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/,
        );
    });

    it("signs in an account on the allowlist and sends the PKCE verifier to GitHub", async () => {
        const { calls } = stubGithub(42);
        const { state, cookie } = await startSignIn(store);
        const verifier = /\.([A-Za-z0-9_-]{43})$/.exec(cookie)?.[1] ?? "";

        const response = await adminCallback(callback(state, cookie), { store });
        expect(response.status).toBe(303);
        expect(response.headers.get("Location")).toBe("/admin");

        const tokenBody = new URLSearchParams(calls[0]?.body);
        expect(tokenBody.get("code")).toBe("the-code");
        expect(tokenBody.get("code_verifier")).toBe(verifier);

        const set = response.headers.getSetCookie();
        // The sign-in cookie is cleared, the session cookie set.
        expect(set[0]).toMatch(/^__Host-trackdown-admin-oauth=; .*Max-Age=0/);
        expect(set[1]).toMatch(
            /^__Host-trackdown-admin=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax$/,
        );
        const signedIn = fresh(`${site}/admin`, {
            headers: { Cookie: cookies(response)[1] ?? "" },
        });
        expect(await sessionUser(store, signedIn)).toEqual({
            githubId: 42,
            login: "octo",
            dev: false,
        });
    });

    it("refuses an account whose GitHub ID is not on the allowlist", async () => {
        stubGithub(99);
        const { state, cookie } = await startSignIn(store);
        const response = await adminCallback(callback(state, cookie), { store });
        expect(response.headers.get("Location")).toBe("/admin?error=denied");
        expect(response.headers.getSetCookie()).toHaveLength(1);
        expect(cookies(response)[0]).toBe("__Host-trackdown-admin-oauth=");
    });

    it("refuses a state that does not match the cookie's, without asking GitHub", async () => {
        const { fetchMock } = stubGithub(42);
        const { cookie } = await startSignIn(store);
        const response = await adminCallback(callback("x".repeat(43), cookie), {
            store,
        });
        expect(response.headers.get("Location")).toBe("/admin?error=failed");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("refuses a callback without the sign-in cookie", async () => {
        const { fetchMock } = stubGithub(42);
        const { state } = await startSignIn(store);
        const response = await adminCallback(callback(state, ""), { store });
        expect(response.headers.get("Location")).toBe("/admin?error=failed");
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("answers a refused code as failed", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(() =>
                Promise.resolve(Response.json({ error: "bad_verification_code" })),
            ),
        );
        const { state, cookie } = await startSignIn(store);
        const response = await adminCallback(callback(state, cookie), { store });
        expect(response.headers.get("Location")).toBe("/admin?error=failed");
    });

    it("answers a session store failure as a server problem, not a GitHub one", async () => {
        stubGithub(42);
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(store, "set").mockRejectedValueOnce(new Error("Redis is down"));
        const { state, cookie } = await startSignIn(store);
        const response = await adminCallback(callback(state, cookie), { store });
        expect(response.headers.get("Location")).toBe("/admin?error=server");
        expect(cookies(response)).toEqual(["__Host-trackdown-admin-oauth="]);
        expect(error).toHaveBeenCalledWith("[admin] Admin request failed", {});
        expect(warn).not.toHaveBeenCalled();
    });

    it("starts a Production sign-in on the site's own host", async () => {
        const response = await adminLogin(
            fresh("https://trackdown-website.vercel.app/admin/login"),
            { store },
        );
        expect(response.status).toBe(303);
        expect(response.headers.get("Location")).toBe(`${site}/admin/login`);
        expect(response.headers.getSetCookie()).toEqual([]);
    });

    it("is off without a session store", async () => {
        const response = await adminLogin(fresh(`${site}/admin/login`), {
            store: null,
        });
        expect(response.headers.get("Location")).toBe("/admin");
        expect(response.headers.getSetCookie()).toEqual([]);
    });

    it("says when the OAuth app is not configured", async () => {
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_CLIENT_SECRET", undefined);
        const response = await adminLogin(fresh(`${site}/admin/login`), {
            store,
        });
        expect(response.headers.get("Location")).toBe("/admin?error=unavailable");
    });

    it("uses the site's own callback URL in Production, the request's elsewhere", () => {
        expect(
            callbackUrl(fresh("https://trackdown-website.vercel.app/admin")),
        ).toBe(`${site}/admin/auth/callback`);
        vi.stubEnv("VERCEL_ENV", undefined);
        expect(callbackUrl(fresh("http://localhost:3000/admin/login"))).toBe(
            "http://localhost:3000/admin/auth/callback",
        );
    });

    it("never uses the local development sign-in in Production", async () => {
        vi.stubEnv("TRACKDOWN_ADMIN_DEV_LOGIN", "true");
        const { location } = await startSignIn(store);
        expect(location.hostname).toBe("github.com");
    });

    it("signs in locally without GitHub when the development sign-in is on", async () => {
        vi.stubEnv("VERCEL_ENV", undefined);
        vi.stubEnv("TRACKDOWN_ADMIN_DEV_LOGIN", "true");
        const response = await adminLogin(
            fresh("http://localhost:3000/admin/login"),
            { store },
        );
        expect(response.headers.get("Location")).toBe("/admin");
        const request = fresh("http://localhost:3000/admin", {
            headers: { Cookie: cookies(response)[0] ?? "" },
        });
        expect(await sessionUser(store, request)).toEqual({
            githubId: 0,
            login: "local-dev",
            dev: true,
        });
    });
});

describe("admin sign-out", () => {
    beforeEach(() => {
        vi.stubEnv("VERCEL_ENV", "production");
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_CLIENT_ID", "client-id");
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_CLIENT_SECRET", "client-secret");
        vi.stubEnv("TRACKDOWN_ADMIN_GITHUB_IDS", "42");
    });

    async function signedIn(store: MemorySessionStore): Promise<string> {
        stubGithub(42);
        const { state, cookie } = await startSignIn(store);
        const response = await adminCallback(callback(state, cookie), { store });
        return cookies(response)[1] ?? "";
    }

    it("deletes the session from the store and clears the cookie", async () => {
        const store = new MemorySessionStore();
        const cookie = await signedIn(store);
        const response = await adminLogout(
            fresh(`${site}/admin/logout`, {
                method: "POST",
                headers: { Cookie: cookie, "Sec-Fetch-Site": "same-origin" },
            }),
            { store },
        );
        expect(response.status).toBe(303);
        expect(response.headers.getSetCookie()[0]).toMatch(
            /^__Host-trackdown-admin=; .*Max-Age=0/,
        );
        const after = fresh(`${site}/admin`, { headers: { Cookie: cookie } });
        expect(await sessionUser(store, after)).toBeNull();
    });

    it("keeps the cookie and says so when the store cannot delete the session", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const store = new MemorySessionStore();
        const cookie = await signedIn(store);
        vi.spyOn(store, "delete").mockRejectedValueOnce(new Error("Redis is down"));
        const response = await adminLogout(
            fresh(`${site}/admin/logout`, {
                method: "POST",
                headers: { Cookie: cookie, "Sec-Fetch-Site": "same-origin" },
            }),
            { store },
        );
        expect(response.status).toBe(303);
        expect(response.headers.get("Location")).toBe("/admin?error=signout");
        expect(response.headers.getSetCookie()).toEqual([]);
    });

    it("refuses a sign-out posted from another site", async () => {
        const store = new MemorySessionStore();
        const cookie = await signedIn(store);
        const response = await adminLogout(
            fresh(`${site}/admin/logout`, {
                method: "POST",
                headers: { Cookie: cookie, "Sec-Fetch-Site": "cross-site" },
            }),
            { store },
        );
        expect(response.status).toBe(403);
        const after = fresh(`${site}/admin`, { headers: { Cookie: cookie } });
        expect(await sessionUser(store, after)).not.toBeNull();
    });
});

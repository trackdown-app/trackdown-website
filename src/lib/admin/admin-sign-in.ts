// Marks this module server-only: it answers the admin sign-in routes.
import "@tanstack/react-start/server-only";
import {
    adminGithubIds,
    devLoginAllowed,
    githubOAuthConfig,
} from "@/lib/admin/admin-config";
import { constantTimeEqual } from "@/lib/admin/admin-auth";
import {
    clearedOauthCookie,
    clearedSessionCookie,
    createSession,
    deleteSession,
    oauthCookie,
    randomId,
    readOauthCookie,
    readSessionId,
    sessionCookie,
} from "@/lib/admin/admin-session";
import type { SignInErrorCode } from "@/lib/admin/admin-status-schema";
import {
    githubAuthorizationUrl,
    githubUserFromCode,
} from "@/lib/admin/github-oauth";
import { sessionStore } from "@/lib/admin/session-store";
import type { SessionStore } from "@/lib/admin/session-store";
import { RateLimit } from "@/lib/api/rate-limit";
import { clientIp } from "@/lib/api/request-guard";
import { createLogger } from "@/lib/logging/logger";
import { siteOrigin } from "@/lib/site-origin";

/** What the sign-in routes need besides the request: the session store. */
export type AdminDeps = { store: SessionStore | null };

/** The store for this request, or `null` while the admin area is off. */
export function defaultAdminDeps(): AdminDeps {
    return { store: sessionStore() };
}

/** Sign-in, callback and sign-out: 20 a minute per IP. */
export const adminSignInRateLimit = new RateLimit({ limit: 20, windowMs: 60_000 });

const log = createLogger("admin");

/** Headers every sign-in answer carries: never kept, never indexed. */
function baseHeaders(): Headers {
    return new Headers({
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
    });
}

/** A 303 to `location`, setting `cookies`. */
function redirect(location: string, cookies: readonly string[] = []): Response {
    const headers = baseHeaders();
    headers.set("Location", location);
    for (const cookie of cookies) {
        headers.append("Set-Cookie", cookie);
    }
    return new Response(null, { status: 303, headers });
}

function adminPage(error?: SignInErrorCode): string {
    return error == null ? "/admin" : `/admin?error=${error}`;
}

/** A plain 429 once `request`'s IP is past the sign-in limit, else `null`. */
function rateLimitRefusal(request: Request): Response | null {
    const result = adminSignInRateLimit.hit(clientIp(request));
    if (result.allowed) return null;
    const headers = baseHeaders();
    headers.set("Retry-After", String(result.retryAfterSeconds));
    headers.set("Content-Type", "text/plain; charset=utf-8");
    return new Response("Too many requests", { status: 429, headers });
}

/**
 * The address GitHub sends the browser back to. In Production it is always
 * the site's own, the one the OAuth app names, whichever host served the
 * sign-in; elsewhere (a local development server with its own OAuth app) it
 * is the request's origin.
 */
export function callbackUrl(request: Request): string {
    const origin =
        process.env["VERCEL_ENV"] === "production"
            ? siteOrigin
            : new URL(request.url).origin;
    return `${origin}/admin/auth/callback`;
}

/**
 * Whether `request` reached a Production host other than the site's own,
 * such as the deployment's `*.vercel.app` address. Compares hosts, not
 * origins, so an internal http request URL still counts as the site's.
 */
function otherProductionHost(request: Request): boolean {
    return (
        process.env["VERCEL_ENV"] === "production" &&
        new URL(request.url).host !== new URL(siteOrigin).host
    );
}

/**
 * `GET /admin/login`: sends the browser to GitHub with a fresh state and
 * PKCE challenge, whose state and verifier wait in a ten-minute cookie. The
 * local development sign-in, when on, signs in straight away instead.
 */
export async function adminLogin(
    request: Request,
    deps: AdminDeps = defaultAdminDeps(),
): Promise<Response> {
    const refused = rateLimitRefusal(request);
    if (refused != null) return refused;
    const store = deps.store;
    // Off (Preview): the admin page says so.
    if (store == null) return redirect(adminPage());
    // GitHub sends the browser back to the site's own host, which never sees
    // a `__Host-` cookie set on another: sign-in starts there instead.
    if (otherProductionHost(request)) {
        return redirect(`${siteOrigin}/admin/login`);
    }
    if (devLoginAllowed()) {
        const id = await createSession(store, {
            githubId: 0,
            login: "local-dev",
            dev: true,
        });
        return redirect(adminPage(), [sessionCookie(request, id)]);
    }
    const config = githubOAuthConfig();
    if (config == null) return redirect(adminPage("unavailable"));
    const state = randomId();
    const codeVerifier = randomId();
    const url = githubAuthorizationUrl(
        config,
        callbackUrl(request),
        state,
        codeVerifier,
    );
    return redirect(url.href, [oauthCookie(request, state, codeVerifier)]);
}

/**
 * `GET /admin/auth/callback`: checks GitHub's state against the cookie's,
 * trades the code (with the PKCE verifier) for the account, and signs it in
 * only while its ID is in `TRACKDOWN_ADMIN_GITHUB_IDS`. Every outcome clears
 * the sign-in cookie, so a state is used once.
 */
export async function adminCallback(
    request: Request,
    deps: AdminDeps = defaultAdminDeps(),
): Promise<Response> {
    const refused = rateLimitRefusal(request);
    if (refused != null) return refused;
    const cleared = clearedOauthCookie(request);
    const store = deps.store;
    if (store == null) return redirect(adminPage(), [cleared]);
    const config = githubOAuthConfig();
    if (config == null) return redirect(adminPage("unavailable"), [cleared]);

    const params = new URL(request.url).searchParams;
    const code = params.get("code");
    const state = params.get("state");
    const saved = readOauthCookie(request);
    if (
        code == null ||
        code === "" ||
        code.length > 512 ||
        state == null ||
        saved == null ||
        !constantTimeEqual(state, saved.state)
    ) {
        log.warn("Admin sign-in refused", {
            "trackdown.refusal_reason": "admin_oauth_failed",
        });
        return redirect(adminPage("failed"), [cleared]);
    }

    let user: { id: number; login: string };
    try {
        user = await githubUserFromCode(
            config,
            callbackUrl(request),
            code,
            saved.codeVerifier,
        );
    } catch {
        // The error itself may hold the code or a GitHub answer: not logged.
        log.warn("Admin sign-in failed", {
            "trackdown.refusal_reason": "admin_oauth_failed",
        });
        return redirect(adminPage("failed"), [cleared]);
    }
    if (!adminGithubIds().has(user.id)) {
        log.warn("Admin sign-in refused", {
            "trackdown.refusal_reason": "admin_not_allowed",
        });
        return redirect(adminPage("denied"), [cleared]);
    }

    try {
        // A sign-in always starts a new session; an older one in this
        // browser is ended.
        const previous = readSessionId(request);
        if (previous != null) await deleteSession(store, previous);
        const id = await createSession(store, {
            githubId: user.id,
            login: user.login,
            dev: false,
        });
        log.info("Admin signed in");
        return redirect(adminPage(), [cleared, sessionCookie(request, id)]);
    } catch {
        // The session store (Redis) failed, not GitHub.
        log.error("Admin request failed");
        return redirect(adminPage("server"), [cleared]);
    }
}

/**
 * Whether `request` is a form post from the site's own pages. A browser
 * sends `Sec-Fetch-Site`; an older one at least `Origin`.
 */
function sameOrigin(request: Request): boolean {
    const fetchSite = request.headers.get("Sec-Fetch-Site");
    if (fetchSite != null) return fetchSite === "same-origin";
    return request.headers.get("Origin") === new URL(request.url).origin;
}

/**
 * `POST /admin/logout`: deletes the session from the store and the cookie
 * from the browser. Only from the site's own pages, so another site cannot
 * sign an admin out. When the store fails, the cookie stays and the page
 * says sign-out did not finish: clearing only the cookie would look signed
 * out while the session itself stayed valid.
 */
export async function adminLogout(
    request: Request,
    deps: AdminDeps = defaultAdminDeps(),
): Promise<Response> {
    const refused = rateLimitRefusal(request);
    if (refused != null) return refused;
    if (!sameOrigin(request)) {
        return new Response(null, { status: 403, headers: baseHeaders() });
    }
    const id = readSessionId(request);
    if (deps.store != null && id != null) {
        try {
            await deleteSession(deps.store, id);
        } catch {
            log.error("Admin request failed");
            return redirect(adminPage("signout"));
        }
    }
    return redirect(adminPage(), [clearedSessionCookie(request)]);
}

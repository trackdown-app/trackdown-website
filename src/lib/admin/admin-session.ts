// Marks this module server-only: it reads and writes admin sessions.
import "@tanstack/react-start/server-only";
import { randomBytes } from "node:crypto";
import { z } from "@/lib/zod";
import { adminGithubIds, devLoginAllowed } from "@/lib/admin/admin-config";
import type { SessionStore } from "@/lib/admin/session-store";

/** A session lasts seven days from sign-in, in Redis and in the cookie. */
export const sessionTtlSeconds = 7 * 24 * 60 * 60;

/** The sign-in's state and PKCE verifier live ten minutes. */
export const oauthTtlSeconds = 10 * 60;

/** 32 random bytes, base64url: a session ID or an OAuth state. */
const randomIdPattern = /^[A-Za-z0-9_-]{43}$/;

const sessionRecordSchema = z.object({
    githubId: z.number().int().nonnegative(),
    login: z.string().min(1).max(64),
    /** A local development session, made without GitHub. */
    dev: z.boolean().optional(),
    createdAt: z.number().int().nonnegative(),
});

export type SessionRecord = z.infer<typeof sessionRecordSchema>;

/** Who is signed in: a GitHub account, or the local development sign-in. */
export type AdminUser = { githubId: number; login: string; dev: boolean };

function sessionKey(id: string): string {
    return `session:${id}`;
}

/** 32 random bytes, base64url. */
export function randomId(): string {
    return randomBytes(32).toString("base64url");
}

/**
 * Whether cookies get `Secure` and the `__Host-` prefix: always on a Vercel
 * Production or Preview deployment, and locally over https. A local
 * development server over plain http gets neither, because Safari refuses a
 * `Secure` cookie from http://localhost. That holds with
 * `VERCEL_ENV=development` too, which `vercel env pull` writes locally.
 */
function secureCookies(request: Request): boolean {
    const environment = process.env["VERCEL_ENV"];
    return (
        environment === "production" ||
        environment === "preview" ||
        new URL(request.url).protocol === "https:"
    );
}

function cookieName(request: Request, name: string): string {
    return secureCookies(request) ? `__Host-${name}` : name;
}

/** `name=value` with the attributes every admin cookie carries. */
function cookie(
    request: Request,
    name: string,
    value: string,
    maxAge: number,
): string {
    return [
        `${cookieName(request, name)}=${value}`,
        "Path=/",
        `Max-Age=${maxAge}`,
        "HttpOnly",
        ...(secureCookies(request) ? ["Secure"] : []),
        "SameSite=Lax",
    ].join("; ");
}

/** The value of cookie `name` on `request`, or `null`. */
function readCookie(request: Request, name: string): string | null {
    const wanted = cookieName(request, name);
    for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
        const separator = part.indexOf("=");
        if (separator === -1) continue;
        if (part.slice(0, separator).trim() === wanted) {
            return part.slice(separator + 1).trim();
        }
    }
    return null;
}

const sessionCookieName = "trackdown-admin";
const oauthCookieName = "trackdown-admin-oauth";

/** The `Set-Cookie` value that holds session `id`. */
export function sessionCookie(request: Request, id: string): string {
    return cookie(request, sessionCookieName, id, sessionTtlSeconds);
}

/** The `Set-Cookie` value that removes the session cookie. */
export function clearedSessionCookie(request: Request): string {
    return cookie(request, sessionCookieName, "", 0);
}

/** The session ID in `request`'s cookie, if it is one this site could have made. */
export function readSessionId(request: Request): string | null {
    const id = readCookie(request, sessionCookieName);
    return id != null && randomIdPattern.test(id) ? id : null;
}

/** The `Set-Cookie` value that holds a sign-in's state and PKCE verifier. */
export function oauthCookie(
    request: Request,
    state: string,
    codeVerifier: string,
): string {
    return cookie(
        request,
        oauthCookieName,
        `${state}.${codeVerifier}`,
        oauthTtlSeconds,
    );
}

/** The `Set-Cookie` value that removes the sign-in cookie. */
export function clearedOauthCookie(request: Request): string {
    return cookie(request, oauthCookieName, "", 0);
}

/** The state and PKCE verifier the sign-in cookie holds, or `null`. */
export function readOauthCookie(
    request: Request,
): { state: string; codeVerifier: string } | null {
    const match = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(
        readCookie(request, oauthCookieName) ?? "",
    );
    return match?.[1] == null || match[2] == null
        ? null
        : { state: match[1], codeVerifier: match[2] };
}

/** A new session for `user`, kept for `sessionTtlSeconds`; returns its ID. */
export async function createSession(
    store: SessionStore,
    user: AdminUser,
    now: number = Date.now(),
): Promise<string> {
    const id = randomId();
    const record: SessionRecord = {
        githubId: user.githubId,
        login: user.login,
        ...(user.dev ? { dev: true } : {}),
        createdAt: now,
    };
    await store.set(sessionKey(id), JSON.stringify(record), sessionTtlSeconds);
    return id;
}

export async function deleteSession(store: SessionStore, id: string): Promise<void> {
    await store.delete(sessionKey(id));
}

/**
 * Whether `record`'s account may still use the admin area, checked on every
 * request: a GitHub account while its ID is on the allowlist, the local
 * development sign-in while that is on.
 */
function stillAllowed(record: SessionRecord): boolean {
    return record.dev === true
        ? devLoginAllowed()
        : adminGithubIds().has(record.githubId);
}

/**
 * Who `request`'s session cookie signs in, or `null`: no cookie, a session
 * Redis no longer has (expired or signed out), or an account no longer
 * allowed, whose session is then deleted.
 */
export async function sessionUser(
    store: SessionStore,
    request: Request,
): Promise<AdminUser | null> {
    const id = readSessionId(request);
    if (id == null) return null;
    const raw = await store.get(sessionKey(id));
    if (raw == null) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        parsed = null;
    }
    const record = sessionRecordSchema.safeParse(parsed);
    if (!record.success || !stillAllowed(record.data)) {
        await deleteSession(store, id);
        return null;
    }
    return {
        githubId: record.data.githubId,
        login: record.data.login,
        dev: record.data.dev === true,
    };
}

// Marks this module server-only: it reads the admin area's secrets.
import "@tanstack/react-start/server-only";

// What the admin area reads from the environment (docs/admin.md). Every value
// is read again on each call, so a changed variable (an ID taken off the
// allowlist) counts from the next request a fresh deploy answers.

/** A non-empty environment variable, or `null`. */
function variable(name: string): string | null {
    const value = process.env[name]?.trim();
    return value == null || value === "" ? null : value;
}

/** Whether Upstash Redis, where sessions live, is configured. */
export function redisConfigured(): boolean {
    return (
        variable("UPSTASH_REDIS_REST_URL") != null &&
        variable("UPSTASH_REDIS_REST_TOKEN") != null
    );
}

/** The GitHub OAuth app's credentials, or `null` while either is missing. */
export function githubOAuthConfig(): {
    clientId: string;
    clientSecret: string;
} | null {
    const clientId = variable("TRACKDOWN_ADMIN_GITHUB_CLIENT_ID");
    const clientSecret = variable("TRACKDOWN_ADMIN_GITHUB_CLIENT_SECRET");
    return clientId == null || clientSecret == null
        ? null
        : { clientId, clientSecret };
}

/**
 * The GitHub user IDs that may sign in: `TRACKDOWN_ADMIN_GITHUB_IDS`,
 * comma-separated. IDs, not logins, because a login can be renamed and then
 * taken by someone else. Anything that is not a positive whole number is
 * left out, and so is one past `Number.MAX_SAFE_INTEGER`, which `Number()`
 * would round to a neighbouring ID: another account's.
 */
export function adminGithubIds(): ReadonlySet<number> {
    const ids = new Set<number>();
    for (const part of (variable("TRACKDOWN_ADMIN_GITHUB_IDS") ?? "").split(",")) {
        const trimmed = part.trim();
        if (!/^[1-9][0-9]*$/.test(trimmed)) continue;
        const id = Number(trimmed);
        if (Number.isSafeInteger(id)) ids.add(id);
    }
    return ids;
}

/** The bearer token scripts send to `/api/admin/*`, or `null` while unset. */
export function adminToken(): string | null {
    return variable("TRACKDOWN_ADMIN_TOKEN");
}

/**
 * Whether the local development sign-in is on: `TRACKDOWN_ADMIN_DEV_LOGIN`
 * is `true`, the server is Vite's development server, and it is not a
 * Vercel Preview or Production deployment. A production build never has
 * `import.meta.env.DEV`, and `VERCEL_ENV=production` refuses it as well, so
 * it cannot work in Production even if the variable were set there.
 */
export function devLoginAllowed(): boolean {
    const environment = process.env["VERCEL_ENV"];
    return (
        import.meta.env.DEV &&
        environment !== "production" &&
        environment !== "preview" &&
        variable("TRACKDOWN_ADMIN_DEV_LOGIN") === "true"
    );
}

/**
 * Whether the admin area is on. It needs Redis for its sessions, so it is
 * off on Preview, which has none; the local development sign-in keeps its
 * sessions in memory instead.
 */
export function adminEnabled(): boolean {
    return redisConfigured() || devLoginAllowed();
}

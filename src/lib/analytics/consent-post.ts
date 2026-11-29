import {
    CONSENT_COOKIE_NAME,
    CONSENT_MAX_AGE_SECONDS,
    consentSettingsParameter,
    createConsentRecord,
} from "@/lib/analytics/consent";
import { readBoundedBody } from "@/lib/api/request-guard";

const maxConsentBodyBytes = 4_096;
const maxReturnPathLength = 2_048;

/** Only a local path can be the destination of a consent form. */
function returnPath(value: string | null, origin: string): string {
    if (
        value == null ||
        value.length > maxReturnPathLength ||
        !value.startsWith("/") ||
        value.startsWith("//") ||
        // eslint-disable-next-line no-control-regex
        /[\\\x00-\x1f\x7f]/.test(value)
    ) {
        return "/";
    }
    let url: URL;
    try {
        url = new URL(value, origin);
    } catch {
        return "/";
    }
    // Reject protocol-relative paths produced by dot-segment normalization
    // (such as `/.//elsewhere.test`).
    if (url.origin !== origin || url.pathname.startsWith("//")) return "/";
    url.searchParams.delete(consentSettingsParameter);
    return `${url.pathname}${url.search}`;
}

/** Native form submission works before hydration and with JavaScript disabled. */
export async function postConsent(request: Request): Promise<Response> {
    const origin = new URL(request.url).origin;
    const fetchSite = request.headers.get("Sec-Fetch-Site");
    const sameOrigin =
        fetchSite != null
            ? fetchSite === "same-origin"
            : request.headers.get("Origin") === origin;
    const headers = new Headers({ "Cache-Control": "private, no-store" });
    if (!sameOrigin) return new Response(null, { status: 403, headers });

    const mediaType =
        request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() ??
        "";
    if (mediaType !== "application/x-www-form-urlencoded") {
        return new Response(null, { status: 400, headers });
    }
    const raw = await readBoundedBody(request, maxConsentBodyBytes);
    if (!raw.ok) {
        return new Response(null, { status: 400, headers });
    }
    const form = new URLSearchParams(new TextDecoder().decode(raw.bytes));
    const answer = form.get("answer");
    if (answer !== "accept" && answer !== "decline") {
        return new Response(null, { status: 400, headers });
    }
    const record = createConsentRecord(
        { analytics: answer === "accept" },
        new Date(),
    );
    headers.set(
        "Set-Cookie",
        `${CONSENT_COOKIE_NAME}=${encodeURIComponent(JSON.stringify(record))}; Path=/; Max-Age=${CONSENT_MAX_AGE_SECONDS}; HttpOnly; SameSite=Lax${import.meta.env.DEV ? "" : "; Secure"}`,
    );
    headers.set(
        "Location",
        `${returnPath(form.get("return"), origin)}#cookie-status`,
    );
    return new Response(null, { status: 303, headers });
}

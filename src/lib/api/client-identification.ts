// Marks this module server-only: it reads the server's environment.
import "@tanstack/react-start/server-only";
import { ApiError } from "@/lib/api/api-error";
import {
    appVersionHeader,
    appVersionPattern,
    clientKeyHeader,
} from "@/lib/api/client-headers";
import { createLogger } from "@/lib/logging/logger";

// Who calls the REST API (docs/api.md#client-identification): every call
// under `/api/v1` but the OpenAPI document names its client key and app
// version, so iOS traffic is told apart and a key can be cut off without
// accounts. The web's server functions do not go through here.

const log = createLogger("api");

/**
 * The client keys the server accepts: `TRACKDOWN_CLIENT_KEYS`, read on every
 * call, comma-separated, so a rotation keeps the old key beside the new one.
 * Unset or empty, no key is accepted.
 */
export function acceptedClientKeys(): ReadonlySet<string> {
    const keys = process.env["TRACKDOWN_CLIENT_KEYS"] ?? "";
    return new Set(
        keys
            .split(",")
            .map((key) => key.trim())
            .filter((key) => key !== ""),
    );
}

let warnedNoKeys = false;

/**
 * `unknown_client` for a call that does not name an accepted client key and
 * a valid app version, else `null`. A refusal is logged through the
 * structured API logger without recording the key or IP.
 */
export function unknownClientError(request: Request): ApiError | null {
    const key = request.headers.get(clientKeyHeader)?.trim() ?? "";
    const version = request.headers.get(appVersionHeader)?.trim() ?? "";
    const keys = acceptedClientKeys();

    let reason: string | null = null;
    let refusalReason:
        | "missing_client_key"
        | "unknown_client_key"
        | "missing_app_version"
        | "invalid_app_version"
        | null = null;
    if (key === "") {
        reason = `no ${clientKeyHeader} header`;
        refusalReason = "missing_client_key";
    } else if (!keys.has(key)) {
        reason = `an unknown ${clientKeyHeader}`;
        refusalReason = "unknown_client_key";
    } else if (!appVersionPattern.test(version)) {
        reason =
            version === ""
                ? `no ${appVersionHeader} header`
                : `an ${appVersionHeader} that is not major.minor[.patch]`;
        refusalReason =
            version === "" ? "missing_app_version" : "invalid_app_version";
    }
    if (reason == null || refusalReason == null) {
        return null;
    }

    if (keys.size === 0 && !warnedNoKeys) {
        warnedNoKeys = true;
        log.error("TRACKDOWN_CLIENT_KEYS is not set; every REST call is refused");
    }
    const path = new URL(request.url).pathname;
    log.warn("API client refused", {
        "trackdown.refusal_reason": refusalReason,
        ...(appVersionPattern.test(version)
            ? { "trackdown.app_version": version }
            : {}),
    });
    return new ApiError("unknown_client", `${path} was called with ${reason}`);
}

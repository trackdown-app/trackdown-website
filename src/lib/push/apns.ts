// Marks this module server-only: it signs with the APNs key and talks to Apple.
import "@tanstack/react-start/server-only";
import { createPrivateKey, sign } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { connect, constants } from "node:http2";
import type { ClientHttp2Session } from "node:http2";
import { z } from "@/lib/zod";
import { errorAttributes } from "@/lib/logging/attributes";
import { createLogger } from "@/lib/logging/logger";
import { deviceTokenSchema } from "@/lib/push/device-schemas";
import type { ApnsEnvironment } from "@/lib/push/device-schemas";
import { forgetRefusedDevice } from "@/lib/push/devices";

// Sends push notifications through Apple's APNs HTTP/2 API
// (docs/push.md#sending-a-push): one HTTP/2 session per APNs environment, an
// ES256 provider token kept for about 50 minutes, a bounded number of
// requests in flight, and a token APNs refuses dropped from the store.

/** Where each APNs environment answers. */
export const apnsOrigins: Readonly<Record<ApnsEnvironment, string>> = {
    production: "https://api.push.apple.com",
    development: "https://api.sandbox.push.apple.com",
};

/**
 * How long one provider token is used: APNs refuses one older than an hour
 * and one refreshed more often than every 20 minutes.
 */
export const providerTokenTtlMs = 50 * 60 * 1000;

/**
 * A session unused for this long is replaced instead of reused: a frozen
 * function or a router may have dropped its connection without a word.
 */
export const sessionIdleMs = 60 * 1000;

/** The largest payload APNs takes for an alert, in bytes. */
export const maxPayloadBytes = 4096;

const log = createLogger("push");

/** The APNs auth key and the app it sends for. */
export type ApnsConfig = {
    keyId: string;
    teamId: string;
    bundleId: string;
    privateKey: KeyObject;
};

/**
 * `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` and `APNS_PRIVATE_KEY` (the
 * `.p8` file's PEM, its line breaks as they are or as `\n`), or `null` while
 * any is unset, as on Preview, or when the key is not a private key (logged).
 */
export function apnsConfigFromEnv(): ApnsConfig | null {
    const keyId = process.env["APNS_KEY_ID"] ?? "";
    const teamId = process.env["APNS_TEAM_ID"] ?? "";
    const bundleId = process.env["APNS_BUNDLE_ID"] ?? "";
    const pem = process.env["APNS_PRIVATE_KEY"] ?? "";
    if (keyId === "" || teamId === "" || bundleId === "" || pem === "") {
        return null;
    }
    let privateKey: KeyObject;
    try {
        privateKey = createPrivateKey(pem.replaceAll("\\n", "\n"));
    } catch (error) {
        log.error("APNs key is invalid", errorAttributes(error));
        return null;
    }
    return { keyId, teamId, bundleId, privateKey };
}

/** One notification for one device. */
export type ApnsNotification = {
    deviceToken: string;
    environment: ApnsEnvironment;
    /** The JSON payload: `aps` and any fields of the app's own. */
    payload: { aps: Record<string, unknown> } & Record<string, unknown>;
    /** `alert` (the default) shows something; `background` wakes the app. */
    pushType?: "alert" | "background";
    /** 10 sends at once (alerts), 5 when convenient (the only one for `background`). */
    priority?: 5 | 10;
    /** Until when APNs keeps trying a device that is offline; unset, its default. */
    expiresAt?: Date;
    /** Replaces a delivered notification with the same id, up to 64 bytes. */
    collapseId?: string;
};

/** What became of one notification. */
export type ApnsResult =
    | { outcome: "sent"; apnsId: string | null }
    /** APNs refused the token for good; it was dropped from the store. */
    | { outcome: "invalid-token"; reason: "Unregistered" | "BadDeviceToken" }
    | {
          outcome: "failed";
          status: number | null;
          reason: string;
          /**
           * Whether sending it again later is safe and may work: APNs answered
           * that it was busy or broken, or was never reached. `false` also for
           * a push that may have arrived, such as one whose answer timed out.
           */
          retryable: boolean;
      };

export type ApnsClientOptions = {
    config: ApnsConfig;
    /** Another origin per environment, such as a test's fake server. */
    origins?: Partial<Record<ApnsEnvironment, string>>;
    /** At most this many requests in flight, over both sessions. Default 20. */
    concurrency?: number;
    /** How long one request may take before it counts as failed. Default 10 s. */
    timeoutMs?: number;
    /** The time in milliseconds. */
    now?: () => number;
    /**
     * Called for a token APNs refused for good, with when APNs found it
     * invalid (ms). Default: drop it from the store unless registered again since.
     */
    onInvalidToken?: (token: string, refusedAt: number) => Promise<unknown>;
};

const errorBodySchema = z.object({
    reason: z.string(),
    timestamp: z.number().optional(),
});

type ApnsResponse = {
    status: number | null;
    apnsId: string | null;
    reason: string;
    timestamp: number | null;
    /** Whether the request may have reached APNs. */
    reached: boolean;
};

type Session = {
    session: ClientHttp2Session;
    inFlight: number;
    /** Whether it ever connected; until then no request has left. */
    connected: boolean;
    /** When a request last started or ended on it (ms). */
    usedAt: number;
    /** Takes no new requests, and is destroyed once its last one ends. */
    retired: boolean;
};

function base64url(value: string): string {
    return Buffer.from(value).toString("base64url");
}

export class ApnsClient {
    readonly #config: ApnsConfig;
    readonly #origins: Readonly<Record<ApnsEnvironment, string>>;
    readonly #concurrency: number;
    readonly #timeoutMs: number;
    readonly #now: () => number;
    readonly #onInvalidToken: (token: string, refusedAt: number) => Promise<unknown>;
    readonly #sessions = new Map<ApnsEnvironment, Session>();
    #providerToken: { value: string; issuedAt: number } | null = null;
    #active = 0;
    readonly #waiting: Array<() => void> = [];

    constructor(options: ApnsClientOptions) {
        this.#config = options.config;
        this.#origins = { ...apnsOrigins, ...options.origins };
        this.#concurrency = Math.max(1, options.concurrency ?? 20);
        this.#timeoutMs = options.timeoutMs ?? 10_000;
        this.#now = options.now ?? Date.now;
        this.#onInvalidToken =
            options.onInvalidToken ??
            ((token, refusedAt) => forgetRefusedDevice(token, refusedAt));
    }

    /**
     * The provider token, kept for `providerTokenTtlMs`. With `expired`, the
     * token APNs called expired, a new one is signed only while the kept one
     * is still that token: every send that saw the same expiry then shares
     * one renewal, as APNs refuses renewals more often than every 20 minutes.
     */
    providerToken(expired?: string): string {
        const now = this.#now();
        const kept = this.#providerToken;
        if (
            kept != null &&
            (expired == null
                ? now - kept.issuedAt < providerTokenTtlMs
                : kept.value !== expired)
        ) {
            return kept.value;
        }
        const header = base64url(
            JSON.stringify({ alg: "ES256", kid: this.#config.keyId }),
        );
        const claims = base64url(
            JSON.stringify({
                iss: this.#config.teamId,
                iat: Math.floor(now / 1000),
            }),
        );
        const signature = sign("sha256", Buffer.from(`${header}.${claims}`), {
            key: this.#config.privateKey,
            dsaEncoding: "ieee-p1363",
        }).toString("base64url");
        const value = `${header}.${claims}.${signature}`;
        this.#providerToken = { value, issuedAt: now };
        return value;
    }

    /** Sends one notification; never throws. */
    async send(notification: ApnsNotification): Promise<ApnsResult> {
        const token = deviceTokenSchema.safeParse(notification.deviceToken);
        if (!token.success) {
            return {
                outcome: "failed",
                status: null,
                reason: "InvalidTokenFormat",
                retryable: false,
            };
        }
        const deviceToken = token.data.toLowerCase();
        const body = JSON.stringify(notification.payload);
        if (Buffer.byteLength(body) > maxPayloadBytes) {
            return {
                outcome: "failed",
                status: null,
                reason: "PayloadTooLarge",
                retryable: false,
            };
        }
        await this.#acquire();
        let response: ApnsResponse;
        try {
            const providerToken = this.providerToken();
            response = await this.#post(
                notification,
                deviceToken,
                body,
                providerToken,
            );
            if (
                response.status === 403 &&
                response.reason === "ExpiredProviderToken"
            ) {
                response = await this.#post(
                    notification,
                    deviceToken,
                    body,
                    this.providerToken(providerToken),
                );
            }
        } catch {
            // Only signing throws: the key cannot sign.
            response = failedResponse("ProviderTokenFailed", true);
        } finally {
            this.#release();
        }
        if (response.status === 200) {
            return { outcome: "sent", apnsId: response.apnsId };
        }
        if (
            (response.status === 410 && response.reason === "Unregistered") ||
            (response.status === 400 && response.reason === "BadDeviceToken")
        ) {
            try {
                await this.#onInvalidToken(
                    deviceToken,
                    response.timestamp ?? this.#now(),
                );
            } catch (error) {
                log.error("Push device store failed", errorAttributes(error));
            }
            return { outcome: "invalid-token", reason: response.reason };
        }
        log.warn("APNs request failed", {
            ...(response.status == null
                ? {}
                : { "http.response.status_code": response.status }),
        });
        return {
            outcome: "failed",
            status: response.status,
            reason: response.reason,
            retryable:
                response.status == null
                    ? !response.reached
                    : response.status === 429 || response.status >= 500,
        };
    }

    /** Sends every notification, at most `concurrency` at a time, in order of the answers. */
    sendAll(notifications: ReadonlyArray<ApnsNotification>): Promise<ApnsResult[]> {
        return Promise.all(
            notifications.map((notification) => this.send(notification)),
        );
    }

    /** Closes both sessions; a later send opens a new one. */
    close(): void {
        for (const { session } of this.#sessions.values()) {
            session.close();
        }
        this.#sessions.clear();
    }

    async #acquire(): Promise<void> {
        if (this.#active < this.#concurrency) {
            this.#active += 1;
            return;
        }
        // `#release` hands its slot straight to the next waiting send.
        await new Promise<void>((resolve) => {
            this.#waiting.push(resolve);
        });
    }

    #release(): void {
        const next = this.#waiting.shift();
        if (next == null) {
            this.#active -= 1;
        } else {
            next();
        }
    }

    /** Stops using a session that may be dead; requests on it may still end. */
    #retire(environment: ApnsEnvironment, entry: Session): void {
        const retiring = entry;
        retiring.retired = true;
        if (this.#sessions.get(environment) === retiring) {
            this.#sessions.delete(environment);
        }
        if (retiring.inFlight === 0) {
            retiring.session.destroy();
        }
    }

    /** The open session of `environment`, or a new one. */
    #session(environment: ApnsEnvironment): Session {
        const existing = this.#sessions.get(environment);
        if (
            existing?.inFlight === 0 &&
            this.#now() - existing.usedAt > sessionIdleMs
        ) {
            this.#retire(environment, existing);
        } else if (
            existing != null &&
            !existing.session.closed &&
            !existing.session.destroyed
        ) {
            return existing;
        }
        const session = connect(this.#origins[environment]);
        const entry: Session = {
            session,
            inFlight: 0,
            connected: false,
            usedAt: this.#now(),
            retired: false,
        };
        session.once("connect", () => {
            entry.connected = true;
        });
        const forget = () => {
            if (this.#sessions.get(environment) === entry) {
                this.#sessions.delete(environment);
            }
        };
        // A failed connection fails its requests; the next send reconnects.
        session.on("error", forget);
        session.on("goaway", forget);
        session.on("close", forget);
        // An idle session does not keep the process alive.
        session.unref();
        this.#sessions.set(environment, entry);
        return entry;
    }

    /** One POST to APNs on the environment's session; never rejects. */
    #post(
        notification: ApnsNotification,
        deviceToken: string,
        body: string,
        providerToken: string,
    ): Promise<ApnsResponse> {
        return new Promise((resolve) => {
            let entry: Session;
            try {
                entry = this.#session(notification.environment);
            } catch {
                resolve(failedResponse("ConnectionFailed", false));
                return;
            }
            entry.inFlight += 1;
            entry.session.ref();
            entry.usedAt = this.#now();
            let settled = false;
            const inFlight = entry;
            const finish = (response: ApnsResponse): void => {
                if (settled) {
                    return;
                }
                settled = true;
                inFlight.inFlight -= 1;
                inFlight.usedAt = this.#now();
                if (inFlight.inFlight === 0 && !inFlight.session.destroyed) {
                    if (inFlight.retired) {
                        inFlight.session.destroy();
                    } else {
                        inFlight.session.unref();
                    }
                }
                resolve(response);
            };
            try {
                this.#request(
                    entry,
                    notification,
                    deviceToken,
                    body,
                    providerToken,
                    finish,
                );
            } catch {
                // A session that is closing refuses new streams.
                finish(failedResponse("ConnectionFailed", false));
            }
        });
    }

    /** One stream on `entry`'s session; `finish` gets its answer, a failure or a timeout. */
    #request(
        entry: Session,
        notification: ApnsNotification,
        deviceToken: string,
        body: string,
        providerToken: string,
        finish: (response: ApnsResponse) => void,
    ): void {
        const stream = entry.session.request({
            ":method": "POST",
            ":path": `/3/device/${deviceToken}`,
            authorization: `bearer ${providerToken}`,
            "apns-topic": this.#config.bundleId,
            "apns-push-type": notification.pushType ?? "alert",
            "apns-priority": String(
                notification.priority ??
                    (notification.pushType === "background" ? 5 : 10),
            ),
            ...(notification.expiresAt == null
                ? {}
                : {
                      "apns-expiration": String(
                          Math.floor(notification.expiresAt.getTime() / 1000),
                      ),
                  }),
            ...(notification.collapseId == null
                ? {}
                : { "apns-collapse-id": notification.collapseId }),
            "content-type": "application/json",
        });
        let status: number | null = null;
        let apnsId: string | null = null;
        let text = "";
        stream.setEncoding("utf8");
        stream.on("response", (headers) => {
            status = headers[":status"] ?? null;
            const id = headers["apns-id"];
            apnsId = typeof id === "string" ? id : null;
        });
        stream.on("data", (chunk: string) => {
            text += chunk;
        });
        // A stream APNs refused, such as one past its GOAWAY, was not processed.
        function reached(): boolean {
            return (
                entry.connected &&
                stream.rstCode !== constants.NGHTTP2_REFUSED_STREAM
            );
        }
        stream.on("end", () => {
            if (status == null) {
                // Ended without an answer: `close` says why.
                return;
            }
            const parsed = parseErrorBody(text);
            finish({
                status,
                apnsId,
                reason: parsed?.reason ?? (status === 200 ? "" : "Unknown"),
                timestamp: parsed?.timestamp ?? null,
                reached: true,
            });
        });
        stream.on("error", () => {
            finish(failedResponse("ConnectionFailed", reached()));
        });
        // After `end` when answered; alone when the session went away.
        stream.on("close", () => {
            finish(failedResponse("ConnectionFailed", reached()));
        });
        stream.setTimeout(this.#timeoutMs, () => {
            stream.close(constants.NGHTTP2_CANCEL);
            // The connection may be dead: the next send opens a new one.
            this.#retire(notification.environment, entry);
            finish(failedResponse("Timeout", entry.connected));
        });
        stream.end(body);
    }
}

/** An answer that never came, for `reason`; `reached` as in `ApnsResponse`. */
function failedResponse(reason: string, reached: boolean): ApnsResponse {
    return { status: null, apnsId: null, reason, timestamp: null, reached };
}

/** APNs' error body (`{"reason":"Unregistered","timestamp":…}`), or `null`. */
function parseErrorBody(text: string): z.output<typeof errorBodySchema> | null {
    try {
        const result = errorBodySchema.safeParse(JSON.parse(text));
        return result.success ? result.data : null;
    } catch {
        return null;
    }
}

let shared: ApnsClient | null = null;

/**
 * The server's APNs client, from `apnsConfigFromEnv`, kept for the life of
 * the instance so its sessions and provider token are reused; `null` while
 * the APNs variables are unset.
 */
export function apnsClientFromEnv(): ApnsClient | null {
    if (shared != null) {
        return shared;
    }
    const config = apnsConfigFromEnv();
    if (config == null) {
        return null;
    }
    shared = new ApnsClient({ config });
    return shared;
}

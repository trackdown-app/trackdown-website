import { generateKeyPairSync, verify } from "node:crypto";
import { constants, createServer } from "node:http2";
import type {
    Http2Server,
    IncomingHttpHeaders,
    ServerHttp2Stream,
} from "node:http2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    ApnsClient,
    apnsConfigFromEnv,
    maxPayloadBytes,
    providerTokenTtlMs,
    sessionIdleMs,
} from "@/lib/push/apns";
import type { ApnsClientOptions, ApnsNotification } from "@/lib/push/apns";

const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
});
const config = {
    keyId: "KEY1234567",
    teamId: "TEAM123456",
    bundleId: "nl.trackdown.Trackdown",
    privateKey,
};
const token = "ab".repeat(32);

type Received = { headers: IncomingHttpHeaders; body: string };
type Reply = (stream: ServerHttp2Stream, received: Received) => void;

/** A fake APNs: an unencrypted HTTP/2 server that answers with `reply`. */
type FakeApns = {
    origin: string;
    received: Array<Received>;
    sessions: () => number;
    server: Http2Server;
};

const servers: Array<Http2Server> = [];
const clients: Array<ApnsClient> = [];

async function fakeApns(reply: Reply = ok): Promise<FakeApns> {
    const server = createServer();
    const received: Array<Received> = [];
    let sessions = 0;
    server.on("session", () => {
        sessions += 1;
    });
    server.on(
        "stream",
        (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
            let body = "";
            stream.setEncoding("utf8");
            stream.on("data", (chunk: string) => {
                body += chunk;
            });
            stream.on("end", () => {
                const entry = { headers, body };
                received.push(entry);
                reply(stream, entry);
            });
        },
    );
    await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
    });
    servers.push(server);
    const address = server.address();
    const port = typeof address === "object" && address != null ? address.port : 0;
    return {
        origin: `http://127.0.0.1:${port}`,
        received,
        sessions: () => sessions,
        server,
    };
}

function ok(stream: ServerHttp2Stream): void {
    stream.respond({ ":status": 200, "apns-id": "id-1" });
    stream.end();
}

function refuse(status: number, body: object): Reply {
    return (stream) => {
        stream.respond({ ":status": status, "content-type": "application/json" });
        stream.end(JSON.stringify(body));
    };
}

function client(
    options: Partial<ApnsClientOptions> & { origin: string },
): ApnsClient {
    const { origin, ...rest } = options;
    const created = new ApnsClient({
        config,
        origins: { production: origin, development: origin },
        onInvalidToken: () => Promise.resolve(),
        ...rest,
    });
    clients.push(created);
    return created;
}

function notification(overrides: Partial<ApnsNotification> = {}): ApnsNotification {
    return {
        deviceToken: token,
        environment: "production",
        payload: { aps: { alert: { title: "Trackdown", body: "Puzzle 142" } } },
        ...overrides,
    };
}

/** The JWT's parts, checked against the key's public half. */
function readJwt(authorization: string | string[] | undefined) {
    expect(typeof authorization).toBe("string");
    const jwt = String(authorization).replace(/^bearer /, "");
    const [header = "", claims = "", signature = ""] = jwt.split(".");
    const valid = verify(
        "sha256",
        Buffer.from(`${header}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
    );
    return {
        jwt,
        valid,
        header: decodeJwtPart(header),
        claims: decodeJwtPart(claims),
    };
}

function decodeJwtPart(part: string): unknown {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
    for (const created of clients.splice(0)) {
        created.close();
    }
    await Promise.all(
        servers.splice(0).map(
            (server) =>
                new Promise<void>((resolve) => {
                    server.close(() => resolve());
                }),
        ),
    );
});

describe("ApnsClient", () => {
    it("POSTs the payload for the device with a signed ES256 provider token", async () => {
        const apns = await fakeApns();
        const now = 1_766_000_000_000;

        const result = await client({ origin: apns.origin, now: () => now }).send(
            notification({ collapseId: "puzzle-142" }),
        );

        expect(result).toEqual({ outcome: "sent", apnsId: "id-1" });
        const [request] = apns.received;
        expect(request?.headers).toMatchObject({
            ":method": "POST",
            ":path": `/3/device/${token}`,
            "apns-topic": "nl.trackdown.Trackdown",
            "apns-push-type": "alert",
            "apns-priority": "10",
            "apns-collapse-id": "puzzle-142",
        });
        expect(JSON.parse(request?.body ?? "")).toEqual(notification().payload);
        const jwt = readJwt(request?.headers.authorization);
        expect(jwt.valid).toBe(true);
        expect(jwt.header).toEqual({ alg: "ES256", kid: "KEY1234567" });
        expect(jwt.claims).toEqual({ iss: "TEAM123456", iat: now / 1000 });
    });

    it("keeps one provider token for about 50 minutes, then signs a new one", async () => {
        const apns = await fakeApns();
        let now = 1_766_000_000_000;
        const apnsClient = client({ origin: apns.origin, now: () => now });

        await apnsClient.send(notification());
        now += providerTokenTtlMs - 1000;
        await apnsClient.send(notification());
        now += 2000;
        await apnsClient.send(notification());

        const [first, second, third] = apns.received.map(
            (request) => readJwt(request.headers.authorization).jwt,
        );
        expect(second).toBe(first);
        expect(third).not.toBe(first);
    });

    it("opens one HTTP/2 session per APNs environment and reuses it", async () => {
        const production = await fakeApns();
        const development = await fakeApns();
        const apnsClient = client({
            origin: production.origin,
            origins: {
                production: production.origin,
                development: development.origin,
            },
        });

        await apnsClient.sendAll([notification(), notification(), notification()]);
        await apnsClient.send(notification({ environment: "development" }));
        await apnsClient.send(notification());

        expect(production.sessions()).toBe(1);
        expect(production.received).toHaveLength(4);
        expect(development.sessions()).toBe(1);
        expect(development.received).toHaveLength(1);
    });

    it("keeps at most `concurrency` requests in flight", async () => {
        let inFlight = 0;
        let most = 0;
        const apns = await fakeApns((stream) => {
            inFlight += 1;
            most = Math.max(most, inFlight);
            setTimeout(() => {
                inFlight -= 1;
                ok(stream);
            }, 10);
        });

        const results = await client({
            origin: apns.origin,
            concurrency: 3,
        }).sendAll(Array.from({ length: 10 }, () => notification()));

        expect(results.every((result) => result.outcome === "sent")).toBe(true);
        expect(apns.received).toHaveLength(10);
        expect(most).toBe(3);
    });

    it("drops a token APNs answers 410 Unregistered, with APNs' time", async () => {
        const apns = await fakeApns(
            refuse(410, { reason: "Unregistered", timestamp: 1_765_000_000_000 }),
        );
        const onInvalidToken = vi.fn(() => Promise.resolve());

        const result = await client({ origin: apns.origin, onInvalidToken }).send(
            notification({ deviceToken: token.toUpperCase() }),
        );

        expect(result).toEqual({ outcome: "invalid-token", reason: "Unregistered" });
        expect(onInvalidToken).toHaveBeenCalledWith(token, 1_765_000_000_000);
    });

    it("drops a token APNs answers 400 BadDeviceToken", async () => {
        const apns = await fakeApns(refuse(400, { reason: "BadDeviceToken" }));
        const onInvalidToken = vi.fn(() => Promise.resolve());

        const result = await client({
            origin: apns.origin,
            onInvalidToken,
            now: () => 42,
        }).send(notification());

        expect(result).toEqual({
            outcome: "invalid-token",
            reason: "BadDeviceToken",
        });
        expect(onInvalidToken).toHaveBeenCalledWith(token, 42);
    });

    it("keeps the token for any other refusal, and logs it", async () => {
        const apns = await fakeApns(refuse(400, { reason: "BadTopic" }));
        const onInvalidToken = vi.fn(() => Promise.resolve());

        const result = await client({ origin: apns.origin, onInvalidToken }).send(
            notification(),
        );

        expect(result).toEqual({
            outcome: "failed",
            status: 400,
            reason: "BadTopic",
            retryable: false,
        });
        expect(onInvalidToken).not.toHaveBeenCalled();
        expect(console.warn).toHaveBeenCalledWith("[push] APNs request failed", {
            "http.response.status_code": 400,
        });
    });

    it("signs a new provider token once when APNs says it expired", async () => {
        let calls = 0;
        const apns = await fakeApns((stream, received) => {
            calls += 1;
            if (calls === 1) {
                refuse(403, { reason: "ExpiredProviderToken" })(stream, received);
            } else {
                ok(stream);
            }
        });
        let now = 1_766_000_000_000;
        const apnsClient = client({ origin: apns.origin, now: () => now });
        apnsClient.providerToken();
        now += 1000;

        const result = await apnsClient.send(notification());

        expect(result.outcome).toBe("sent");
        const [first, second] = apns.received.map(
            (request) => readJwt(request.headers.authorization).jwt,
        );
        expect(second).not.toBe(first);
    });

    it("signs one new provider token for every send that saw it expire", async () => {
        let expired: string | null = null;
        const apns = await fakeApns((stream, received) => {
            const jwt = readJwt(received.headers.authorization).jwt;
            expired ??= jwt;
            if (jwt === expired) {
                refuse(403, { reason: "ExpiredProviderToken" })(stream, received);
            } else {
                ok(stream);
            }
        });

        const results = await client({
            origin: apns.origin,
            concurrency: 5,
        }).sendAll(Array.from({ length: 5 }, () => notification()));

        expect(results.every((result) => result.outcome === "sent")).toBe(true);
        const tokens = new Set(
            apns.received.map(
                (request) => readJwt(request.headers.authorization).jwt,
            ),
        );
        expect(apns.received).toHaveLength(10);
        expect(tokens.size).toBe(2);
    });

    it("refuses a payload over 4 KB without calling APNs", async () => {
        const apns = await fakeApns();

        const result = await client({ origin: apns.origin }).send(
            notification({
                payload: { aps: { alert: "x".repeat(maxPayloadBytes) } },
            }),
        );

        expect(result).toEqual({
            outcome: "failed",
            status: null,
            reason: "PayloadTooLarge",
            retryable: false,
        });
        expect(apns.received).toHaveLength(0);
    });

    it("answers a failure, never throws, when APNs cannot be reached", async () => {
        const apns = await fakeApns();
        await new Promise<void>((resolve) => {
            apns.server.close(() => resolve());
        });

        const result = await client({ origin: apns.origin }).send(notification());

        expect(result).toEqual({
            outcome: "failed",
            status: null,
            reason: "ConnectionFailed",
            // It never left, so sending it again cannot send it twice.
            retryable: true,
        });
    });

    it("gives up on a request APNs does not answer in time", async () => {
        const apns = await fakeApns(() => {});

        const result = await client({ origin: apns.origin, timeoutMs: 50 }).send(
            notification(),
        );

        expect(result).toEqual({
            outcome: "failed",
            status: null,
            reason: "Timeout",
            // It may have arrived.
            retryable: false,
        });
    });

    it("opens a new session after a timeout, as the old one may be dead", async () => {
        const slow = "cd".repeat(32);
        const apns = await fakeApns((stream, { headers }) => {
            if (headers[":path"] !== `/3/device/${slow}`) {
                ok(stream);
            }
        });
        const apnsClient = client({ origin: apns.origin, timeoutMs: 50 });

        await apnsClient.send(notification({ deviceToken: slow }));
        const result = await apnsClient.send(notification());

        expect(result.outcome).toBe("sent");
        expect(apns.sessions()).toBe(2);
    });

    it("lets other requests end on a session that timed out", async () => {
        const slow = "cd".repeat(32);
        const apns = await fakeApns((stream, { headers }) => {
            if (headers[":path"] !== `/3/device/${slow}`) {
                // Answers its headers in time and the rest after the timeout.
                stream.respond({ ":status": 200, "apns-id": "id-1" });
                setTimeout(() => stream.write(" "), 30);
                setTimeout(() => stream.end(), 80);
            }
        });

        const results = await client({ origin: apns.origin, timeoutMs: 60 }).sendAll(
            [notification({ deviceToken: slow }), notification()],
        );

        expect(results.map(({ outcome }) => outcome)).toEqual(["failed", "sent"]);
    });

    it("replaces a session that was idle for more than a minute", async () => {
        const apns = await fakeApns();
        let now = 1_766_000_000_000;
        const apnsClient = client({ origin: apns.origin, now: () => now });

        await apnsClient.send(notification());
        now += sessionIdleMs;
        await apnsClient.send(notification());
        expect(apns.sessions()).toBe(1);
        now += sessionIdleMs + 1;
        await apnsClient.send(notification());

        expect(apns.sessions()).toBe(2);
        expect(apns.received).toHaveLength(3);
    });

    it.each([
        // Refused, as past a GOAWAY: certainly not processed.
        [constants.NGHTTP2_REFUSED_STREAM, true],
        [constants.NGHTTP2_INTERNAL_ERROR, false],
    ])(
        "calls a stream reset with code %i retryable: %s",
        async (code, retryable) => {
            const apns = await fakeApns((stream) => {
                // The server's own end of the stream errors with the code too.
                stream.on("error", () => {});
                stream.close(code);
            });

            const result = await client({ origin: apns.origin }).send(
                notification(),
            );

            expect(result).toEqual({
                outcome: "failed",
                status: null,
                reason: "ConnectionFailed",
                retryable,
            });
        },
    );

    it.each([
        [429, "TooManyRequests"],
        [503, "ServiceUnavailable"],
    ])("calls a %i answer retryable", async (status, reason) => {
        const apns = await fakeApns(refuse(status, { reason }));

        const result = await client({ origin: apns.origin }).send(notification());

        expect(result).toEqual({
            outcome: "failed",
            status,
            reason,
            retryable: true,
        });
    });
});

describe("apnsConfigFromEnv", () => {
    it("is null while a variable is unset, as on Preview", () => {
        vi.stubEnv("APNS_KEY_ID", "KEY1234567");
        vi.stubEnv("APNS_TEAM_ID", "TEAM123456");
        vi.stubEnv("APNS_BUNDLE_ID", "nl.trackdown.Trackdown");
        vi.stubEnv("APNS_PRIVATE_KEY", undefined);

        expect(apnsConfigFromEnv()).toBeNull();
    });

    it("reads the .p8 key with its line breaks written as \\n", () => {
        const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
        vi.stubEnv("APNS_KEY_ID", "KEY1234567");
        vi.stubEnv("APNS_TEAM_ID", "TEAM123456");
        vi.stubEnv("APNS_BUNDLE_ID", "nl.trackdown.Trackdown");
        vi.stubEnv("APNS_PRIVATE_KEY", pem.trim().replaceAll("\n", "\\n"));

        const read = apnsConfigFromEnv();

        expect(read?.keyId).toBe("KEY1234567");
        expect(read?.privateKey.asymmetricKeyType).toBe("ec");
    });

    it("is null, and logs it, when the key is not a private key", () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.stubEnv("APNS_KEY_ID", "KEY1234567");
        vi.stubEnv("APNS_TEAM_ID", "TEAM123456");
        vi.stubEnv("APNS_BUNDLE_ID", "nl.trackdown.Trackdown");
        vi.stubEnv("APNS_PRIVATE_KEY", "not a key");

        expect(apnsConfigFromEnv()).toBeNull();
        expect(error).toHaveBeenCalledWith(
            "[push] APNs key is invalid",
            expect.objectContaining({ "error.type": "internal_error" }),
        );
    });
});

import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiErrorBodySchema } from "@/lib/api/api-error";
import { isServerFnRequest } from "@/lib/api/request-guard";
import type { RestContext, RestHandler } from "@/lib/api/rest";
import {
    attestChallengeHandlers,
    attestHandlers,
    deviceHandlers,
    guessHandlers,
    metaHandlers,
    puzzleArchiveHandlers,
    revealHandlers,
    stationsHandlers,
    todayPuzzleHandlers,
    unknownOperationHandlers,
} from "@/lib/api/v1-handlers";
import {
    guessOutputSchema,
    metaOutputSchema,
    puzzleArchiveOutputSchema,
    revealOutputSchema,
    stationsOutputSchema,
    todayPuzzleOutputSchema,
} from "@/lib/game/schemas";
import { serviceContext } from "@/lib/game/service-context";
import { deviceRedisFromEnv } from "@/lib/push/device-redis";
import { FakeDeviceRedis } from "@/test/fake-device-redis";

// The push device store: none by default, as on Preview; a test hands in an
// in-memory one.
vi.mock("@/lib/push/device-redis", () => ({
    deviceRedisFromEnv: vi.fn(() => null),
}));

// The REST routes over the fixture, never the real data: the services get
// a context that reads `fixtures/trackdown-data/`.
vi.mock("@/lib/game/service-context", async () => {
    const { createGameData } = await import("@/lib/data/game-data");
    const { readDataDir } = await import("@/lib/data/read-data-dir");
    const dir = resolve(import.meta.dirname, "../../../fixtures/trackdown-data");
    return {
        serviceContext: {
            data: createGameData(readDataDir(dir)),
            dataRef: "abc123",
            // The fixture's puzzle 2.
            now: () => new Date("2026-06-19T12:00:00.000Z"),
        },
    };
});

/** The headers of the iOS app, with a key the server accepts in these tests. */
const ios = {
    "Trackdown-Client-Key": "test-key",
    "Trackdown-App-Version": "1.4.2",
};

beforeEach(() => {
    vi.stubEnv("TRACKDOWN_CLIENT_KEYS", "old-key, test-key");
});

/** Calls `handler` the way Start does, with the app's request for `path`. */
function call(
    handler: RestHandler,
    path: string,
    method = "GET",
    params: Record<string, string> = {},
): Promise<Response> {
    return handler({
        request: new Request(new URL(path, "http://localhost"), {
            method,
            headers: ios,
        }),
        params,
    });
}

describe("Preview without App Attest configuration", () => {
    beforeEach(() => {
        vi.stubEnv("VERCEL_ENV", "preview");
        for (const name of [
            "TRACKDOWN_ATTEST_MODE",
            "UPSTASH_REDIS_REST_URL",
            "UPSTASH_REDIS_REST_TOKEN",
            "TRACKDOWN_ATTEST_TEAM_ID",
            "TRACKDOWN_ATTEST_BUNDLE_ID",
            "TRACKDOWN_ATTEST_REQUIRED_CLIENT_KEYS",
            "TRACKDOWN_ATTEST_ALLOW_DEVELOPMENT",
        ]) {
            vi.stubEnv(name, undefined);
        }
    });

    it("serves game reads and writes using existing client headers", async () => {
        const meta = await call(metaHandlers.GET, "/api/v1/meta");
        expect(meta.status).toBe(200);
        expect(metaOutputSchema.parse(await meta.json()).network).toBe("nl");
        const stations = await call(
            stationsHandlers.GET,
            "/api/v1/nl/stations",
            "GET",
            { network: "nl" },
        );
        expect(stations.status).toBe(200);
        expect(stations.headers.get("Cache-Control")).toBe("private, max-age=86400");
        const guess = await guessHandlers.POST({
            request: new Request("http://localhost/api/v1/nl/puzzles/2/guesses", {
                method: "POST",
                headers: { ...ios, "x-real-ip": "203.0.113.22" },
                body: JSON.stringify({ guess: "dlt" }),
            }),
            params: { network: "nl", number: "2" },
        });
        expect(guess.status).toBe(200);
        expect(guessOutputSchema.parse(await guess.json()).guess).toBe("dlt");
    });

    it("returns ordinary API 404s for disabled enrollment endpoints", async () => {
        for (const [path, handler] of [
            ["/api/v1/attest/challenge", attestChallengeHandlers.POST],
            ["/api/v1/attest", attestHandlers.POST],
        ] satisfies Array<[string, RestHandler]>) {
            const response = await handler({
                request: new Request(`http://localhost${path}`, {
                    method: "POST",
                    headers: { ...ios, "x-real-ip": "203.0.113.22" },
                    body: JSON.stringify({
                        keyId: Buffer.alloc(32, 1).toString("base64"),
                        challenge: "a".repeat(64),
                        attestation: "YWJj",
                    }),
                }),
                params: {},
            });
            expect(response.status).toBe(404);
            expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
                "not_found",
            );
        }
    });
});

describe("GET /api/v1/meta", () => {
    it("answers 200 with the service's answer as JSON", async () => {
        const response = await call(metaHandlers.GET, "/api/v1/meta");

        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toContain("application/json");
        const body = metaOutputSchema.parse(await response.json());
        expect(body).toMatchObject({
            network: "nl",
            dataRef: "abc123",
            feed: "fixture",
        });
    });

    it("reads the network from the query string", async () => {
        const response = await call(metaHandlers.GET, "/api/v1/meta?network=nl");

        expect(response.status).toBe(200);
    });

    it("answers 400 invalid_input for a network the game has no data for", async () => {
        const response = await call(metaHandlers.GET, "/api/v1/meta?network=de");

        expect(response.status).toBe(400);
        const body = apiErrorBodySchema.parse(await response.json());
        expect(body.error.code).toBe("invalid_input");
        expect(body.error.message).toContain("network");
    });

    it("answers 500 internal_error without the error's own message", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(serviceContext.data, "meta").mockRejectedValue(
            new Error("nl/meta.json is missing from the data directory"),
        );

        const response = await call(metaHandlers.GET, "/api/v1/meta");

        expect(response.status).toBe(500);
        const body = apiErrorBodySchema.parse(await response.json());
        expect(body.error.code).toBe("internal_error");
        expect(body.error.message).not.toContain("meta.json");
    });

    it("answers 405 method_not_allowed for another method", async () => {
        const response = await call(metaHandlers.ANY, "/api/v1/meta", "POST");

        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("GET");
        expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
            "method_not_allowed",
        );
    });
});

describe("GET /api/v1/{network}/puzzles/today", () => {
    const path = "/api/v1/nl/puzzles/today";

    it("answers 200 with today's puzzle, without its station", async () => {
        const response = await call(todayPuzzleHandlers.GET, path, "GET", {
            network: "nl",
        });

        expect(response.status).toBe(200);
        const json: unknown = await response.json();
        expect(todayPuzzleOutputSchema.parse(json)).toEqual({
            network: "nl",
            number: 2,
            date: "2026-06-19",
            maxGuesses: 6,
            nextPuzzleAt: "2026-06-19T22:00:00.000Z",
        });
        // Puzzle 2's mystery station.
        expect(JSON.stringify(json)).not.toContain("ech");
    });

    it("is kept privately by a client until the next puzzle starts, never by the CDN", async () => {
        const response = await call(todayPuzzleHandlers.GET, path, "GET", {
            network: "nl",
        });

        // 12:00Z to 22:00Z, Amsterdam's midnight in summer time.
        expect(response.headers.get("Cache-Control")).toBe("private, max-age=36000");
        expect(response.headers.get("Vercel-CDN-Cache-Control")).toBeNull();
    });

    it("answers 400 invalid_input for a network the game has no data for", async () => {
        const response = await call(
            todayPuzzleHandlers.GET,
            "/api/v1/de/puzzles/today",
            "GET",
            { network: "de" },
        );

        expect(response.status).toBe(400);
        const body = apiErrorBodySchema.parse(await response.json());
        expect(body.error.code).toBe("invalid_input");
        expect(body.error.message).toContain("network");
    });

    it("takes the network from the path, not the query string", async () => {
        const response = await call(
            todayPuzzleHandlers.GET,
            `${path}?network=be`,
            "GET",
            { network: "nl" },
        );

        expect(response.status).toBe(200);
    });

    it("answers 404 not_found on a day without a puzzle", async () => {
        vi.spyOn(serviceContext, "now").mockReturnValue(
            new Date("2030-01-01T12:00:00.000Z"),
        );

        const response = await call(todayPuzzleHandlers.GET, path, "GET", {
            network: "nl",
        });

        expect(response.status).toBe(404);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
            "not_found",
        );
    });

    it("answers 405 method_not_allowed for another method", async () => {
        const response = await call(todayPuzzleHandlers.ANY, path, "POST", {
            network: "nl",
        });

        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("GET");
    });
});

describe("GET /api/v1/{network}/puzzles", () => {
    const path = "/api/v1/nl/puzzles";

    it("answers 200 with every puzzle up to today's, never kept", async () => {
        const response = await call(puzzleArchiveHandlers.GET, path, "GET", {
            network: "nl",
        });

        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        const json: unknown = await response.json();
        expect(puzzleArchiveOutputSchema.parse(json)).toEqual({
            network: "nl",
            puzzles: [
                { number: 1, date: "2026-06-18" },
                { number: 2, date: "2026-06-19" },
            ],
        });
        // Puzzle 1's and 2's mystery stations.
        expect(JSON.stringify(json)).not.toContain("chr");
        expect(JSON.stringify(json)).not.toContain("ech");
    });

    it("answers 400 invalid_input for a network the game has no data for", async () => {
        const response = await call(
            puzzleArchiveHandlers.GET,
            "/api/v1/de/puzzles",
            "GET",
            { network: "de" },
        );

        expect(response.status).toBe(400);
        expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
            "invalid_input",
        );
    });

    it("answers 405 method_not_allowed for another method", async () => {
        const response = await call(puzzleArchiveHandlers.ANY, path, "POST", {
            network: "nl",
        });

        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("GET");
    });
});

describe("POST /api/v1/{network}/puzzles/{n}/guesses", () => {
    /** A POST of `body` to puzzle `number`'s guesses. */
    function post(body: string, number = "2"): Promise<Response> {
        return guessHandlers.POST({
            request: new Request(
                new URL(`/api/v1/nl/puzzles/${number}/guesses`, "http://localhost"),
                {
                    method: "POST",
                    headers: { ...ios, "Content-Type": "application/json" },
                    body,
                },
            ),
            params: { network: "nl", number },
        });
    }

    it("answers 200 with the trip, its unguessed changes hidden", async () => {
        const response = await post(
            JSON.stringify({ guess: "dlt", earlierGuesses: ["chr"] }),
        );

        expect(response.status).toBe(200);
        const json: unknown = await response.json();
        expect(guessOutputSchema.parse(json)).toMatchObject({
            number: 2,
            guess: "dlt",
            correct: false,
            totalMinutes: 69,
        });
        // Puzzle 2's mystery station.
        expect(JSON.stringify(json)).not.toContain("ech");
    });

    it("takes the puzzle from the path, not the body", async () => {
        const response = await post(JSON.stringify({ guess: "dlt", number: 3 }));

        expect(response.status).toBe(200);
    });

    it("answers 404 not_found for a puzzle after today's", async () => {
        const response = await post(JSON.stringify({ guess: "dlt" }), "3");

        expect(response.status).toBe(404);
        expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
            "not_found",
        );
    });

    it("answers 400 invalid_input for a station that does not exist", async () => {
        const response = await post(JSON.stringify({ guess: "xyz" }));

        expect(response.status).toBe(400);
        expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
            "invalid_input",
        );
    });

    it("answers 400 invalid_input for a body that is not a JSON object", async () => {
        for (const body of ["not json", "[]", "null"]) {
            const response = await post(body);

            expect(response.status).toBe(400);
            expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
                "invalid_input",
            );
        }
    });

    it("answers 400 invalid_input for an oversized request body", async () => {
        const response = await post(
            JSON.stringify({ guess: "dlt", pad: "a".repeat(40_000) }),
        );

        expect(response.status).toBe(400);
        expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
            "invalid_input",
        );
    });

    it("answers 405 method_not_allowed for another method", async () => {
        const response = await call(
            guessHandlers.ANY,
            "/api/v1/nl/puzzles/2/guesses",
            "GET",
            { network: "nl", number: "2" },
        );

        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("POST");
    });
});

describe("POST /api/v1/{network}/puzzles/{n}/reveal", () => {
    /** A POST of `body` to puzzle `number`'s reveal. */
    function post(body: string, number = "2"): Promise<Response> {
        return revealHandlers.POST({
            request: new Request(
                new URL(`/api/v1/nl/puzzles/${number}/reveal`, "http://localhost"),
                {
                    method: "POST",
                    headers: { ...ios, "Content-Type": "application/json" },
                    body,
                },
            ),
            params: { network: "nl", number },
        });
    }

    it("answers 200 with the station and full trips of a finished game", async () => {
        const response = await post(JSON.stringify({ guesses: ["dlt", "ech"] }));

        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        const json: unknown = await response.json();
        expect(revealOutputSchema.parse(json)).toMatchObject({
            number: 2,
            station: "ech",
            solved: true,
            guesses: [
                {
                    guess: "dlt",
                    steps: [
                        { kind: "ride" },
                        { kind: "change", station: "chr" },
                        { kind: "ride" },
                        { kind: "change", station: "alf" },
                        { kind: "ride" },
                    ],
                    totalMinutes: 69,
                },
                { guess: "ech", correct: true },
            ],
        });
    });

    it("answers 403 game_not_over and no answer before the game is over", async () => {
        const response = await post(
            JSON.stringify({ guesses: ["alf", "brv", "chr", "dlt"] }),
        );

        expect(response.status).toBe(403);
        const json: unknown = await response.json();
        expect(apiErrorBodySchema.parse(json).error.code).toBe("game_not_over");
        // Puzzle 2's mystery station.
        expect(JSON.stringify(json)).not.toContain("ech");
    });

    it("answers 404 not_found for a puzzle after today's", async () => {
        const response = await post(JSON.stringify({ guesses: ["alf"] }), "3");

        expect(response.status).toBe(404);
    });

    it("answers 405 method_not_allowed for another method", async () => {
        const response = await call(
            revealHandlers.ANY,
            "/api/v1/nl/puzzles/2/reveal",
            "GET",
            { network: "nl", number: "2" },
        );

        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("POST");
    });
});

describe("GET /api/v1/{network}/stations", () => {
    const path = "/api/v1/nl/stations";

    it("answers 200 with every guessable station, kept privately by the client", async () => {
        const response = await call(stationsHandlers.GET, path, "GET", {
            network: "nl",
        });

        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("private, max-age=86400");
        expect(response.headers.get("Vercel-CDN-Cache-Control")).toBeNull();
        const body = stationsOutputSchema.parse(await response.json());
        expect(body.locale).toBe("nl");
        expect(body.stations).toHaveLength(5);
    });

    it("reads the locale from the query string", async () => {
        const response = await call(
            stationsHandlers.GET,
            `${path}?locale=en`,
            "GET",
            { network: "nl" },
        );

        expect(response.status).toBe(200);
        expect(stationsOutputSchema.parse(await response.json()).locale).toBe("en");
    });

    it("answers 400 invalid_input, never kept, for a locale the site does not have", async () => {
        const response = await call(
            stationsHandlers.GET,
            `${path}?locale=es`,
            "GET",
            { network: "nl" },
        );

        expect(response.status).toBe(400);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(response.headers.get("Vercel-CDN-Cache-Control")).toBeNull();
        const body = apiErrorBodySchema.parse(await response.json());
        expect(body.error.code).toBe("invalid_input");
        expect(body.error.message).toContain("locale");
    });

    it("answers 500 internal_error, never kept, when the data fails", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(serviceContext.data, "stations").mockRejectedValue(
            new Error("nl/stations.json is missing from the data directory"),
        );

        const response = await call(stationsHandlers.GET, path, "GET", {
            network: "nl",
        });

        expect(response.status).toBe(500);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
    });

    it("answers 405 method_not_allowed for another method", async () => {
        const response = await call(stationsHandlers.ANY, path, "POST", {
            network: "nl",
        });

        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("GET");
    });
});

describe("the rate limit on a guess and the reveal", () => {
    /** A POST of a guess at puzzle 2 from `ip`. */
    function guessFrom(ip: string): Promise<Response> {
        return guessHandlers.POST({
            request: new Request("http://localhost/api/v1/nl/puzzles/2/guesses", {
                method: "POST",
                headers: {
                    ...ios,
                    "Content-Type": "application/json",
                    "x-real-ip": ip,
                },
                body: JSON.stringify({ guess: "dlt" }),
            }),
            params: { network: "nl", number: "2" },
        });
    }

    it("answers 429 rate_limited with Retry-After past the limit, and logs it once", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        for (let hit = 0; hit < 60; hit += 1) {
            expect((await guessFrom("203.0.113.1")).status).toBe(200);
        }

        const refused = await guessFrom("203.0.113.1");
        const again = await guessFrom("203.0.113.1");

        expect(refused.status).toBe(429);
        expect(apiErrorBodySchema.parse(await refused.json()).error.code).toBe(
            "rate_limited",
        );
        expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
        expect(refused.headers.get("Cache-Control")).toBe("no-store");
        expect(again.status).toBe(429);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith("[api] API rate limit exceeded", {
            "trackdown.refusal_reason": "rate_limited",
        });
    });

    it("enforces a tighter per-IP rate limit on reveal", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        function revealFrom(ip: string): Promise<Response> {
            return revealHandlers.POST({
                request: new Request("http://localhost/api/v1/nl/puzzles/2/reveal", {
                    method: "POST",
                    headers: { ...ios, "x-real-ip": ip },
                    body: JSON.stringify({ guesses: ["ech"] }),
                }),
                params: { network: "nl", number: "2" },
            });
        }

        for (let hit = 0; hit < 15; hit += 1) {
            expect((await revealFrom("203.0.113.15")).status).toBe(200);
        }
        expect((await revealFrom("203.0.113.15")).status).toBe(429);
        // Denied reveals must not drain the shared guess quota.
        for (let hit = 0; hit < 50; hit += 1) {
            expect((await revealFrom("203.0.113.15")).status).toBe(429);
        }
        expect((await guessFrom("203.0.113.15")).status).toBe(200);
    });

    it("distinguishes direct server-function HTTP calls from SSR page navigations", () => {
        expect(
            isServerFnRequest(
                new Request("https://trackdown.nl/nl", {
                    headers: { "Sec-Fetch-Site": "cross-site" },
                }),
            ),
        ).toBe(false);
        expect(
            isServerFnRequest(new Request("https://trackdown.nl/_serverFn/abc")),
        ).toBe(true);
        expect(
            isServerFnRequest(new Request("https://trackdown.nl/en/_serverFn/abc")),
        ).toBe(true);
    });

    it("counts each IP on its own", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        for (let hit = 0; hit < 61; hit += 1) {
            await guessFrom("203.0.113.2");
        }

        expect((await guessFrom("203.0.113.3")).status).toBe(200);
    });

    it("shares one limit between a guess and the reveal", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        for (let hit = 0; hit < 60; hit += 1) {
            await guessFrom("203.0.113.4");
        }

        const response = await revealHandlers.POST({
            request: new Request("http://localhost/api/v1/nl/puzzles/2/reveal", {
                method: "POST",
                headers: { ...ios, "x-real-ip": "203.0.113.4" },
                body: JSON.stringify({ guesses: ["ech"] }),
            }),
            params: { network: "nl", number: "2" },
        });

        expect(response.status).toBe(429);
    });
});

describe("a cross-origin browser call", () => {
    /** A GET of the stations with `headers`. */
    function stations(headers: Record<string, string>): Promise<Response> {
        return stationsHandlers.GET({
            request: new Request("http://localhost/api/v1/nl/stations", {
                headers: { ...ios, ...headers },
            }),
            params: { network: "nl" },
        });
    }

    it("answers 403 cross_origin, without CORS headers, for another origin", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});

        const response = await stations({ Origin: "https://scraper.example" });

        expect(response.status).toBe(403);
        expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
            "cross_origin",
        );
        expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
        expect(response.headers.get("Cache-Control")).toBe("no-store");
    });

    it("refuses a preflight from another origin", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});

        const response = await guessHandlers.ANY({
            request: new Request("http://localhost/api/v1/nl/puzzles/2/guesses", {
                method: "OPTIONS",
                headers: {
                    Origin: "https://scraper.example",
                    "Access-Control-Request-Method": "POST",
                },
            }),
            params: { network: "nl", number: "2" },
        });

        expect(response.status).toBe(403);
        expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    });

    it("refuses an Origin of null", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});

        expect((await stations({ Origin: "null" })).status).toBe(403);
    });

    it("refuses a scheme mismatch and cross-site fetch metadata", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});

        expect((await stations({ Origin: "https://localhost" })).status).toBe(403);
        expect((await stations({ "Sec-Fetch-Site": "cross-site" })).status).toBe(
            403,
        );
        expect((await stations({ "Sec-Fetch-Site": "same-site" })).status).toBe(403);
    });

    it("answers the site's own origin and a call without Origin, such as iOS", async () => {
        expect((await stations({ Origin: "http://localhost" })).status).toBe(200);
        expect((await stations({})).status).toBe(200);
    });
});

describe("the client's key and version", () => {
    /** A GET of the stations with only `headers`, none of the app's. */
    function stations(headers: Record<string, string>): Promise<Response> {
        return stationsHandlers.GET({
            request: new Request("http://localhost/api/v1/nl/stations", { headers }),
            params: { network: "nl" },
        });
    }

    async function expectUnknownClient(response: Response): Promise<void> {
        expect(response.status).toBe(401);
        expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
            "unknown_client",
        );
        expect(response.headers.get("Cache-Control")).toBe("no-store");
    }

    it("answers 401 unknown_client without the headers, and logs it", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

        await expectUnknownClient(await stations({}));
        expect(warn).toHaveBeenCalledWith("[api] API client refused", {
            "trackdown.refusal_reason": "missing_client_key",
        });
    });

    it("refuses a key the server does not accept", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});

        await expectUnknownClient(
            await stations({ ...ios, "Trackdown-Client-Key": "cut-off-key" }),
        );
    });

    it("refuses a missing or malformed app version", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});

        await expectUnknownClient(
            await stations({ "Trackdown-Client-Key": "test-key" }),
        );
        await expectUnknownClient(
            await stations({ ...ios, "Trackdown-App-Version": "latest" }),
        );
    });

    it("accepts every key of TRACKDOWN_CLIENT_KEYS, so a rotation keeps the old one", async () => {
        expect((await stations(ios)).status).toBe(200);
        expect(
            (await stations({ ...ios, "Trackdown-Client-Key": "old-key" })).status,
        ).toBe(200);
        expect(
            (await stations({ ...ios, "Trackdown-App-Version": "2.0" })).status,
        ).toBe(200);
    });

    it("refuses every call while TRACKDOWN_CLIENT_KEYS is unset", async () => {
        vi.stubEnv("TRACKDOWN_CLIENT_KEYS", undefined);
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});

        await expectUnknownClient(await stations(ios));
    });

    it("refuses before the rate limit counts, so it never spends an IP's calls", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        function request(headers: Record<string, string>): Promise<Response> {
            return guessHandlers.POST({
                request: new Request(
                    "http://localhost/api/v1/nl/puzzles/2/guesses",
                    {
                        method: "POST",
                        headers: { ...headers, "x-real-ip": "203.0.113.9" },
                        body: JSON.stringify({ guess: "dlt" }),
                    },
                ),
                params: { network: "nl", number: "2" },
            });
        }
        for (let hit = 0; hit < 60; hit += 1) {
            await expectUnknownClient(await request({}));
        }

        expect((await request(ios)).status).toBe(200);
    });

    it("guards another method and an unknown path too", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        function bare(path: string, method: string): RestContext {
            return {
                request: new Request(new URL(path, "http://localhost"), { method }),
                params: {},
            };
        }

        await expectUnknownClient(
            await metaHandlers.ANY(bare("/api/v1/meta", "DELETE")),
        );
        await expectUnknownClient(
            await unknownOperationHandlers.ANY(bare("/api/v1/secrets", "GET")),
        );
    });
});

describe("/api/v1/devices/{deviceToken}", () => {
    const token = "ab".repeat(32);
    const path = `/api/v1/devices/${token}`;
    const registration = {
        environment: "production",
        locale: "nl",
        timeZone: "Europe/Amsterdam",
        network: "nl",
        topics: ["news", "upcoming:nl"],
    };
    let redis: FakeDeviceRedis;

    beforeEach(() => {
        redis = new FakeDeviceRedis();
        vi.mocked(deviceRedisFromEnv).mockReturnValue(redis);
    });

    function send(
        method: "PUT" | "DELETE",
        options: { token?: string; body?: string; ip?: string } = {},
    ): Promise<Response> {
        const deviceToken = options.token ?? token;
        const handler =
            method === "PUT" ? deviceHandlers.PUT : deviceHandlers.DELETE;
        return handler({
            request: new Request(`http://localhost/api/v1/devices/${deviceToken}`, {
                method,
                headers: { ...ios, "x-real-ip": options.ip ?? "203.0.113.30" },
                ...(options.body == null ? {} : { body: options.body }),
            }),
            params: { deviceToken },
        });
    }

    it("PUT answers 204 without a body and stores the device", async () => {
        const response = await send("PUT", { body: JSON.stringify(registration) });

        expect(response.status).toBe(204);
        expect(await response.text()).toBe("");
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(redis.members("topic:upcoming:nl")).toEqual([token]);
        expect(redis.members("tz:Europe/Amsterdam")).toEqual([token]);
    });

    it("PUT answers 400 invalid_input for a bad body or token", async () => {
        for (const response of [
            await send("PUT", {
                body: JSON.stringify({ ...registration, timeZone: "Mars/Olympus" }),
            }),
            await send("PUT", { body: JSON.stringify(registration), token: "abc" }),
            await send("PUT", { body: "[]" }),
        ]) {
            expect(response.status).toBe(400);
            expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
                "invalid_input",
            );
        }
        expect(redis.keys()).toEqual([]);
    });

    it("DELETE answers 204 and forgets the device, also one it does not know", async () => {
        await send("PUT", { body: JSON.stringify(registration) });

        expect((await send("DELETE")).status).toBe(204);
        expect(redis.keys()).toEqual([]);
        expect((await send("DELETE")).status).toBe(204);
    });

    it("answers 503 service_unavailable without Redis, as on Preview", async () => {
        vi.mocked(deviceRedisFromEnv).mockReturnValue(null);

        for (const response of [
            await send("PUT", { body: JSON.stringify(registration) }),
            await send("DELETE"),
        ]) {
            expect(response.status).toBe(503);
            expect(response.headers.get("Cache-Control")).toBe("no-store");
            expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
                "service_unavailable",
            );
        }
    });

    it("answers 405 for another method, naming PUT and DELETE", async () => {
        const response = await call(deviceHandlers.ANY, path, "GET");

        expect(response.status).toBe(405);
        expect(response.headers.get("Allow")).toBe("PUT, DELETE");
    });

    it("answers 429 past 30 calls a minute per IP", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const ip = "203.0.113.31";
        for (let calls = 0; calls < 30; calls += 1) {
            expect((await send("DELETE", { ip })).status).toBe(204);
        }

        const response = await send("DELETE", { ip });

        expect(response.status).toBe(429);
        expect(response.headers.get("Retry-After")).not.toBeNull();
    });

    it("refuses a call without the app's headers", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const response = await deviceHandlers.PUT({
            request: new Request(`http://localhost${path}`, {
                method: "PUT",
                body: JSON.stringify(registration),
            }),
            params: { deviceToken: token },
        });

        expect(response.status).toBe(401);
        expect(redis.keys()).toEqual([]);
    });
});

describe("an unknown path under /api/v1", () => {
    it("answers 404 not_found in the API's error format", async () => {
        const response = await call(
            unknownOperationHandlers.ANY,
            "/api/v1/stations",
        );

        expect(response.status).toBe(404);
        expect(apiErrorBodySchema.parse(await response.json()).error.code).toBe(
            "not_found",
        );
    });
});

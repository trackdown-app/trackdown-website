import { describe, expect, it } from "vitest";
import { audienceText, deliveryText, topicChoices } from "@/lib/admin/campaign-text";
import {
    campaignInputOf,
    emptyFields,
    firstError,
    localeOfError,
    testInputOf,
} from "@/lib/admin/compose-fields";
import type { ComposeFields } from "@/lib/admin/compose-fields";
import { createCampaignInputSchema } from "@/lib/push/campaign-schemas";

const now = Date.parse("2026-12-24T08:00:00.000Z");

function fields(overrides: Partial<ComposeFields> = {}): ComposeFields {
    return {
        ...emptyFields,
        content: {
            ...emptyFields.content,
            en: { title: " Hello ", body: "A new network" },
        },
        ...overrides,
    };
}

describe("campaignInputOf", () => {
    it("makes a campaign the server takes, without the empty languages", () => {
        const { value, errors } = campaignInputOf(fields(), now);

        expect(errors).toEqual({});
        expect(value).toEqual({
            content: { en: { title: "Hello", body: "A new network" } },
            audience: { kind: "everyone" },
            link: "/",
            delivery: { mode: "instant" },
        });
        expect(createCampaignInputSchema.safeParse(value).success).toBe(true);
    });

    it("reads the time on Amsterdam's clock, in winter and summer", () => {
        for (const [time, at] of [
            ["2026-12-25T09:00", "2026-12-25T08:00:00.000Z"],
            ["2027-07-01T09:00", "2027-07-01T07:00:00.000Z"],
        ] as const) {
            expect(
                campaignInputOf(fields({ timing: "amsterdam", time }), now).value
                    ?.delivery,
            ).toEqual({ mode: "instant", at });
        }
    });

    it("keeps a local time that has passed only in some zones", () => {
        expect(
            campaignInputOf(
                fields({
                    timing: "local",
                    time: "2026-12-24T08:30",
                    ifPassed: "send",
                }),
                now,
            ).value?.delivery,
        ).toEqual({
            mode: "local",
            localTime: "2026-12-24T08:30",
            ifPassed: "send",
        });
    });

    it("keeps only the lists with a choice", () => {
        expect(
            campaignInputOf(
                fields({ audienceKind: "filtered", networks: ["nl", "be"] }),
                now,
            ).value?.audience,
        ).toEqual({ kind: "filtered", networks: ["nl", "be"] });
    });

    it.each([
        [{ content: emptyFields.content }, ["title-en", "body-en"]],
        [
            {
                content: {
                    ...fields().content,
                    nl: { title: "Hallo", body: " " },
                },
            },
            ["body-nl"],
        ],
        [{ audienceKind: "filtered" as const }, ["audience"]],
        [{ link: "https://example.com" }, ["link"]],
        [{ link: "" }, ["link"]],
        [{ timing: "amsterdam" as const }, ["time"]],
        [{ timing: "amsterdam" as const, time: "2026-12-24T08:59" }, ["time"]],
        [{ timing: "local" as const, time: "2026-12-20T09:00" }, ["time"]],
    ])("refuses %j", (overrides, keys) => {
        const { value, errors } = campaignInputOf(fields(overrides), now);

        expect(value).toBeNull();
        expect(Object.keys(errors)).toEqual(keys);
    });

    it("finds the first wrong field on the page and its tab", () => {
        const { errors } = campaignInputOf(
            fields({
                link: "",
                content: { ...fields().content, fr: { title: "", body: "Salut" } },
            }),
            now,
        );

        expect(firstError(errors)).toBe("title-fr");
        expect(localeOfError("title-fr")).toBe("fr");
        expect(localeOfError("link")).toBeNull();
    });
});

describe("testInputOf", () => {
    it("needs a token, but no audience or time", () => {
        const unfinished = fields({
            audienceKind: "filtered",
            timing: "amsterdam",
        });

        expect(
            testInputOf(
                unfinished,
                { token: "a".repeat(64), environment: "development" },
                "nl",
            ),
        ).toEqual({
            value: {
                deviceToken: "a".repeat(64),
                environment: "development",
                locale: "nl",
                content: { en: { title: "Hello", body: "A new network" } },
                link: "/",
            },
            errors: {},
        });
        expect(
            Object.keys(
                testInputOf(
                    unfinished,
                    { token: "nonsense", environment: "production" },
                    "en",
                ).errors,
            ),
        ).toEqual(["token"]);
    });
});

describe("the wording", () => {
    it("names topics, audiences and moments in English", () => {
        expect(topicChoices.map(({ label }) => label)).toContain(
            "Upcoming: Germany",
        );
        expect(
            audienceText({
                kind: "filtered",
                topics: ["news"],
                networks: ["be", "nl"],
            }),
        ).toBe("Topic: News · Network: Netherlands or Belgium");
        expect(
            deliveryText({ mode: "instant", at: "2026-12-25T08:00:00.000Z" }),
        ).toBe("Fri 25 Dec 2026, 09:00 in Amsterdam");
        expect(
            deliveryText({
                mode: "local",
                localTime: "2026-12-25T09:00",
                ifPassed: "skip",
            }),
        ).toBe(
            "Fri 25 Dec 2026, 09:00 on each device's clock, left out where that has passed",
        );
    });
});

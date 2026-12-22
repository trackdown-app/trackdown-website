import { amsterdam } from "@/lib/admin/campaign-text";
import type { NetworkId } from "@/lib/data/networks";
import {
    campaignAudienceSchema,
    campaignLinkSchema,
    campaignTextLimits,
} from "@/lib/push/campaign-schemas";
import type {
    CampaignAudience,
    CampaignContent,
    CampaignDelivery,
    CreateCampaignInput,
    TestNotificationInput,
} from "@/lib/push/campaign-schemas";
import { localTimeToInstant, previewSlots } from "@/lib/push/campaign-slots";
import { deviceTokenSchema } from "@/lib/push/device-schemas";
import type { ApnsEnvironment, PushTopic } from "@/lib/push/device-schemas";
import { locales } from "@/paraglide/runtime";
import type { Locale } from "@/paraglide/runtime";

// The compose form's fields as they are typed, and what they make once they
// are right (docs/admin.md#notifications). Pure, so a test needs no page. The
// server checks everything again.

/** The locales in the order of the form's tabs: English first, as it is required. */
export const composeLocales: ReadonlyArray<Locale> = [
    "en",
    ...locales.filter((locale) => locale !== "en"),
];

export type ComposeFields = {
    content: Record<Locale, { title: string; body: string }>;
    audienceKind: CampaignAudience["kind"];
    topics: ReadonlyArray<PushTopic>;
    networks: ReadonlyArray<NetworkId>;
    locales: ReadonlyArray<Locale>;
    link: string;
    timing: "now" | "amsterdam" | "local";
    /** `YYYY-MM-DDTHH:mm`, on Amsterdam's clock or each device's. */
    time: string;
    ifPassed: "send" | "skip";
};

export const emptyFields: ComposeFields = {
    content: {
        en: { title: "", body: "" },
        nl: { title: "", body: "" },
        de: { title: "", body: "" },
        fr: { title: "", body: "" },
    },
    audienceKind: "everyone",
    topics: [],
    networks: [],
    locales: [],
    link: "/",
    timing: "now",
    time: "",
    ifPassed: "skip",
};

export type ComposeErrorKey =
    `title-${Locale}` | `body-${Locale}` | "audience" | "link" | "time" | "token";

export type ComposeErrors = Partial<Record<ComposeErrorKey, string>>;

/** The order of the fields on the page, to find the first wrong one. */
const errorOrder: ReadonlyArray<ComposeErrorKey> = [
    ...composeLocales.flatMap((locale): Array<ComposeErrorKey> => [
        `title-${locale}`,
        `body-${locale}`,
    ]),
    "audience",
    "link",
    "time",
    "token",
];

export function firstError(errors: ComposeErrors): ComposeErrorKey | null {
    return errorOrder.find((key) => errors[key] != null) ?? null;
}

/** The locale whose tab holds the field of `key`, or `null` outside the tabs. */
export function localeOfError(key: ComposeErrorKey): Locale | null {
    return (
        composeLocales.find(
            (locale) => key === `title-${locale}` || key === `body-${locale}`,
        ) ?? null
    );
}

type Checked<Value> = { value: Value | null; errors: ComposeErrors };

function textError(text: string, limit: number, name: string): string | null {
    if (text === "") {
        return `Write a ${name}.`;
    }
    return text.length > limit ? `Use at most ${limit} characters.` : null;
}

/** The text per locale. One left empty is left out; one half written is wrong. */
function checkContent(fields: ComposeFields): Checked<CampaignContent> {
    const errors: ComposeErrors = {};
    const written: Partial<CampaignContent> = {};
    for (const locale of composeLocales) {
        const title = fields.content[locale].title.trim();
        const body = fields.content[locale].body.trim();
        if (locale !== "en" && title === "" && body === "") {
            continue;
        }
        const titleError = textError(title, campaignTextLimits.title, "title");
        const bodyError = textError(body, campaignTextLimits.body, "message");
        if (titleError != null) {
            errors[`title-${locale}`] = titleError;
        }
        if (bodyError != null) {
            errors[`body-${locale}`] = bodyError;
        }
        written[locale] = { title, body };
    }
    const { en, ...others } = written;
    return { value: en == null ? null : { en, ...others }, errors };
}

function checkLink(fields: ComposeFields): Checked<string> {
    const link = campaignLinkSchema.safeParse(fields.link.trim());
    return link.success
        ? { value: link.data, errors: {} }
        : {
              value: null,
              errors: {
                  link: "Use a path on the site, such as /ret or /nl/archief.",
              },
          };
}

/** The audience picked, or `null` for a filter that names nothing yet. */
export function audienceOf(
    fields: Pick<ComposeFields, "audienceKind" | "topics" | "networks" | "locales">,
): CampaignAudience | null {
    const audience = campaignAudienceSchema.safeParse(
        fields.audienceKind === "everyone"
            ? { kind: "everyone" }
            : {
                  kind: "filtered",
                  ...(fields.topics.length > 0 ? { topics: fields.topics } : {}),
                  ...(fields.networks.length > 0
                      ? { networks: fields.networks }
                      : {}),
                  ...(fields.locales.length > 0 ? { locales: fields.locales } : {}),
              },
    );
    return audience.success ? audience.data : null;
}

/** Whether `time` is a whole `YYYY-MM-DDTHH:mm`, as a `datetime-local` field gives it. */
export function isWholeTime(time: string): boolean {
    return (
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(time) &&
        !Number.isNaN(Date.parse(`${time}:00.000Z`))
    );
}

/** Every time zone this browser knows. The server adds any a device has besides. */
export function allZones(): ReadonlyArray<string> {
    return ["UTC", ...Intl.supportedValuesOf("timeZone")];
}

function checkDelivery(
    { timing, time, ifPassed }: ComposeFields,
    now: number,
): Checked<CampaignDelivery> {
    if (timing === "now") {
        return { value: { mode: "instant" }, errors: {} };
    }
    if (!isWholeTime(time)) {
        return { value: null, errors: { time: "Pick a date and a time." } };
    }
    if (timing === "amsterdam") {
        const at = localTimeToInstant(time, amsterdam);
        return at < now
            ? { value: null, errors: { time: "This time has passed." } }
            : {
                  value: { mode: "instant", at: new Date(at).toISOString() },
                  errors: {},
              };
    }
    if (previewSlots(time, allZones(), now).every(({ passed }) => passed)) {
        return {
            value: null,
            errors: { time: "This time has passed everywhere." },
        };
    }
    return { value: { mode: "local", localTime: time, ifPassed }, errors: {} };
}

/** The campaign `fields` make at `now` (ms), or `null` and what is wrong with them. */
export function campaignInputOf(
    fields: ComposeFields,
    now: number,
): Checked<CreateCampaignInput> {
    const content = checkContent(fields);
    const audience = audienceOf(fields);
    const link = checkLink(fields);
    const delivery = checkDelivery(fields, now);
    const errors: ComposeErrors = {
        ...content.errors,
        ...(audience == null
            ? { audience: "Pick at least one topic, network or language." }
            : {}),
        ...link.errors,
        ...delivery.errors,
    };
    if (
        firstError(errors) != null ||
        content.value == null ||
        audience == null ||
        link.value == null ||
        delivery.value == null
    ) {
        return { value: null, errors };
    }
    return {
        value: {
            content: content.value,
            audience,
            link: link.value,
            delivery: delivery.value,
        },
        errors,
    };
}

/** The device a test goes to, as kept in this browser. */
export type TestDevice = { token: string; environment: ApnsEnvironment };

/** The test `fields` make for `device` in `locale`, or `null` and what is wrong. */
export function testInputOf(
    fields: ComposeFields,
    device: TestDevice,
    locale: Locale,
): Checked<TestNotificationInput> {
    const content = checkContent(fields);
    const link = checkLink(fields);
    const token = deviceTokenSchema.safeParse(device.token);
    const errors: ComposeErrors = {
        ...content.errors,
        ...link.errors,
        ...(token.success
            ? {}
            : { token: "Paste the device token: 64 or more hex characters." }),
    };
    if (
        firstError(errors) != null ||
        content.value == null ||
        link.value == null ||
        !token.success
    ) {
        return { value: null, errors };
    }
    return {
        value: {
            deviceToken: token.data,
            environment: device.environment,
            locale,
            content: content.value,
            link: link.value,
        },
        errors,
    };
}

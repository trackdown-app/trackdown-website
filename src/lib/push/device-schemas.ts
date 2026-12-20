import { z } from "@/lib/zod";
import { networkIdSchema, networkIds, upcomingNetworks } from "@/lib/data/networks";
import { locales } from "@/paraglide/runtime";

// The input of the push device operations (docs/push.md#registering-a-device).
// Holds no server code, so the OpenAPI document can read it.

/**
 * An APNs device token as the app sends it: hex, two characters a byte. A
 * token is 32 bytes today; Apple says the length may grow, so up to 100
 * bytes are taken. Upper case is allowed and stored lower case.
 */
export const deviceTokenSchema = z
    .string()
    .regex(/^(?:[0-9a-fA-F]{2}){32,100}$/, "not an APNs device token in hex");

/** Which APNs environment issued the token: a debug build's is `development`. */
export const apnsEnvironmentSchema = z.enum(["production", "development"]);

export type ApnsEnvironment = z.infer<typeof apnsEnvironmentSchema>;

/** Whether `zone` is a time zone the runtime knows, such as `Europe/Amsterdam`. */
function isTimeZone(zone: string): boolean {
    try {
        new Intl.DateTimeFormat("en", { timeZone: zone });
        return true;
    } catch {
        return false;
    }
}

/**
 * An IANA time zone, such as `Europe/Amsterdam` (`TimeZone.current.identifier`
 * on iOS). No UTC offsets: a zone keeps its summer time. The service stores
 * the runtime's canonical spelling.
 */
export const timeZoneSchema = z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z][A-Za-z0-9_+\-/]*$/, "not an IANA time zone")
    .refine(isTimeZone, "not an IANA time zone");

/**
 * The networks `upcoming:{network}` may name: every upcoming one, by its
 * region code in lower case (`de`), and every network the game has. A
 * network that leaves `upcomingNetworks` for `networks` is expected to keep
 * that id, so an app subscribed before it launched is not refused after.
 */
const upcomingTopicNetworks = [
    ...new Set([
        ...networkIds,
        ...upcomingNetworks.map((region) => region.toLowerCase()),
    ]),
];

/**
 * What a device wants to hear about: `news`, `new-networks` (any network
 * joins the game), and `upcoming:{network}` (news of that one network, such
 * as `upcoming:de` for Germany's launch).
 */
export const pushTopicSchema = z.enum([
    "news",
    "new-networks",
    ...upcomingTopicNetworks.map((network) => `upcoming:${network}`),
]);

export type PushTopic = z.infer<typeof pushTopicSchema>;

/**
 * The topics a registration may send: topic-shaped strings, so an app that
 * still sends a topic the server has since dropped keeps registering. The
 * service keeps only those `pushTopicSchema` knows.
 */
export const requestedTopicsSchema = z
    .array(z.string().regex(/^[a-z0-9][a-z0-9:-]{0,39}$/))
    .max(20)
    .describe(
        `The topics to hear about: ${pushTopicSchema.options.map((topic) => `\`${topic}\``).join(", ")}. A topic the server does not know is ignored.`,
    );

/** `PUT /api/v1/devices/{deviceToken}`: the token from the path, the rest from the body. */
export const registerDeviceInputSchema = z.object({
    deviceToken: deviceTokenSchema,
    environment: apnsEnvironmentSchema,
    locale: z.enum(locales),
    timeZone: timeZoneSchema,
    network: networkIdSchema,
    topics: requestedTopicsSchema,
});

export type RegisterDeviceInput = z.output<typeof registerDeviceInputSchema>;

/** `DELETE /api/v1/devices/{deviceToken}`: only the token, from the path. */
export const removeDeviceInputSchema = z.object({
    deviceToken: deviceTokenSchema,
});

export type RemoveDeviceInput = z.output<typeof removeDeviceInputSchema>;

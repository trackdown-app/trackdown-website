import { m } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import type { Locale } from "@/paraglide/runtime";
import { networks, regionName } from "@/lib/data/networks";
import type { NetworkId } from "@/lib/data/networks";

/**
 * The names of the networks without a region, which are not a whole
 * country: the London Underground is not "United Kingdom", nor Rotterdam's
 * metro and tram "Netherlands".
 */
const ownNames: Partial<
    Record<NetworkId, (inputs: object, options: { locale: Locale }) => string>
> = {
    lu: m["networks.lu"],
    ret: m["networks.ret"],
};

/**
 * The network's name in the page's language, or in `locale`, as the network
 * pill shows it: its country's name ("Nederland", "Netherlands"), so a
 * country's network needs no message, or its own ("London Underground")
 * (docs/network-picker.md#the-picker).
 */
export function networkName(
    network: NetworkId,
    locale: Locale = getLocale(),
): string {
    const own = ownNames[network];
    if (own != null) {
        return own({}, { locale });
    }
    const { region } = networks[network];
    return region == null ? network.toUpperCase() : regionName(region, locale);
}

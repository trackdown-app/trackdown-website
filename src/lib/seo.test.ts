import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { networkIdSchema } from "@/lib/data/networks";
import { z } from "@/lib/zod";
import { overwriteGetLocale } from "@/paraglide/runtime";
import { languageAlternates, pageUrl, seo } from "@/lib/seo";
import type { HeadTags } from "@/lib/seo";

function metaContent(tags: HeadTags, key: string): string | undefined {
    return tags.meta
        .find((tag) => tag.name === key || tag.property === key)
        ?.content?.toString();
}

function link(tags: HeadTags, rel: string, hrefLang?: string): string | undefined {
    return tags.links.find(
        (tag) => tag.rel === rel && (hrefLang == null || tag.hrefLang === hrefLang),
    )?.href;
}

describe("pageUrl", () => {
    it("puts a page on the site's address in each language", () => {
        expect(pageUrl("/nl", "nl")).toBe("https://www.trackdown.nl/nl");
        expect(pageUrl("/nl", "en")).toBe("https://www.trackdown.nl/en/nl");
        expect(pageUrl("/hoe-te-spelen", "en")).toBe(
            "https://www.trackdown.nl/en/hoe-te-spelen",
        );
    });

    it("drops an index route's trailing slash", () => {
        expect(pageUrl("/nl/archief/", "nl")).toBe(
            "https://www.trackdown.nl/nl/archief",
        );
        expect(pageUrl("/nl/archief/", "en")).toBe(
            "https://www.trackdown.nl/en/nl/archief",
        );
    });
});

describe("languageAlternates", () => {
    it("lists Dutch, English, German, French and the Dutch page as x-default", () => {
        expect(languageAlternates("/nl")).toEqual([
            { hrefLang: "nl", href: "https://www.trackdown.nl/nl" },
            { hrefLang: "en", href: "https://www.trackdown.nl/en/nl" },
            { hrefLang: "de", href: "https://www.trackdown.nl/de/nl" },
            { hrefLang: "fr", href: "https://www.trackdown.nl/fr/nl" },
            { hrefLang: "x-default", href: "https://www.trackdown.nl/nl" },
        ]);
    });
});

describe("seo", () => {
    const options = {
        title: "Trackdown NL · Puzzel 142",
        description: "Puzzel 142: welk station is het mysterie van vandaag?",
        path: "/nl/",
    };

    it("gives a Dutch page its canonical URL, both hreflang links and x-default", () => {
        const tags = seo(options);

        expect(link(tags, "canonical")).toBe("https://www.trackdown.nl/nl");
        expect(link(tags, "alternate", "nl")).toBe("https://www.trackdown.nl/nl");
        expect(link(tags, "alternate", "en")).toBe("https://www.trackdown.nl/en/nl");
        expect(link(tags, "alternate", "x-default")).toBe(
            "https://www.trackdown.nl/nl",
        );
        expect(metaContent(tags, "og:locale")).toBe("nl_NL");
        expect(metaContent(tags, "og:locale:alternate")).toBe("en_GB");
    });

    it("points an English page's canonical URL at the English page", () => {
        overwriteGetLocale(() => "en");
        const tags = seo(options);

        expect(link(tags, "canonical")).toBe("https://www.trackdown.nl/en/nl");
        expect(link(tags, "alternate", "nl")).toBe("https://www.trackdown.nl/nl");
        expect(link(tags, "alternate", "en")).toBe("https://www.trackdown.nl/en/nl");
        expect(metaContent(tags, "og:locale")).toBe("en_GB");
        expect(metaContent(tags, "og:locale:alternate")).toBe("nl_NL");
    });

    it("previews a link with the title, description and the share image", () => {
        const tags = seo(options);

        expect(tags.meta).toContainEqual({ title: options.title });
        expect(metaContent(tags, "description")).toBe(options.description);
        expect(metaContent(tags, "og:title")).toBe(options.title);
        expect(metaContent(tags, "og:description")).toBe(options.description);
        expect(metaContent(tags, "og:url")).toBe("https://www.trackdown.nl/nl");
        expect(metaContent(tags, "og:image")).toBe(
            "https://www.trackdown.nl/og-image.png",
        );
        expect(metaContent(tags, "og:image:width")).toBe("1200");
        expect(metaContent(tags, "og:image:height")).toBe("630");
        expect(metaContent(tags, "twitter:card")).toBe("summary_large_image");
        expect(metaContent(tags, "twitter:image")).toBe(
            "https://www.trackdown.nl/og-image.png",
        );
    });
});

describe("apple-app-site-association", () => {
    it("scopes universal links to valid network game and archive paths only", () => {
        const file = resolve(
            import.meta.dirname,
            "../../public/.well-known/apple-app-site-association",
        );
        const parsed = z
            .object({
                applinks: z.object({
                    details: z
                        .array(
                            z.object({
                                appIDs: z.array(z.string()).min(1),
                                components: z
                                    .array(z.object({ "/": z.string() }))
                                    .min(1),
                            }),
                        )
                        .min(1),
                }),
            })
            .parse(JSON.parse(readFileSync(file, "utf8")));

        const paths = parsed.applinks.details.flatMap((detail) =>
            detail.components.map((component) => component["/"]),
        );
        for (const path of paths) {
            expect(path).not.toMatch(/^\/(?:en|de|fr)\/\*$/);
            const match =
                /^(?:\/(?:en|de|fr))?\/([a-z]+)(?:\/archief(?:\/\*)?)?$/.exec(path);
            expect(match, path).not.toBeNull();
            expect(networkIdSchema.safeParse(match?.[1]).success, path).toBe(true);
        }
    });
});

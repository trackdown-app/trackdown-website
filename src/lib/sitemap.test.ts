import { describe, expect, it } from "vitest";
import { robotsTxt, sitemapPaths, sitemapXml } from "@/lib/sitemap";

describe("sitemapPaths", () => {
    it("lists every network's game and archive, How to play, About, Privacy and Terms", () => {
        expect(sitemapPaths()).toEqual([
            "/nl",
            "/nl/archief",
            "/gb",
            "/gb/archief",
            "/lu",
            "/lu/archief",
            "/ret",
            "/ret/archief",
            "/be",
            "/be/archief",
            "/hoe-te-spelen",
            "/over",
            "/privacy",
            "/voorwaarden",
        ]);
    });
});

describe("sitemapXml", () => {
    const xml = sitemapXml();

    it("lists every page in every language", () => {
        for (const url of [
            "https://www.trackdown.nl/nl",
            "https://www.trackdown.nl/en/nl",
            "https://www.trackdown.nl/de/nl",
            "https://www.trackdown.nl/fr/nl",
            "https://www.trackdown.nl/nl/archief",
            "https://www.trackdown.nl/en/nl/archief",
            "https://www.trackdown.nl/gb",
            "https://www.trackdown.nl/en/gb/archief",
            "https://www.trackdown.nl/de/gb/archief",
            "https://www.trackdown.nl/lu",
            "https://www.trackdown.nl/en/lu/archief",
            "https://www.trackdown.nl/ret",
            "https://www.trackdown.nl/fr/ret/archief",
            "https://www.trackdown.nl/be",
            "https://www.trackdown.nl/de/be/archief",
            "https://www.trackdown.nl/hoe-te-spelen",
            "https://www.trackdown.nl/en/hoe-te-spelen",
            "https://www.trackdown.nl/fr/hoe-te-spelen",
        ]) {
            expect(xml).toContain(`<loc>${url}</loc>`);
        }
        // Fourteen pages, four languages each.
        expect(xml.match(/<url>/g)).toHaveLength(56);
    });

    it("names each page's language versions, as its head does", () => {
        expect(xml).toContain(
            '<xhtml:link rel="alternate" hreflang="en" href="https://www.trackdown.nl/en/hoe-te-spelen"/>',
        );
        expect(xml).toContain(
            '<xhtml:link rel="alternate" hreflang="x-default" href="https://www.trackdown.nl/hoe-te-spelen"/>',
        );
    });

    it("lists no API route", () => {
        expect(xml).not.toContain("/api/");
    });

    it("lists no admin page", () => {
        expect(xml).not.toContain("/admin");
    });
});

describe("robotsTxt", () => {
    it("keeps crawlers out of the API and points to the sitemap", () => {
        const robots = robotsTxt();

        expect(robots).toContain("Disallow: /api/\n");
        expect(robots).toContain("Disallow: /_serverFn/\n");
        expect(robots).toContain("Sitemap: https://www.trackdown.nl/sitemap.xml\n");
    });
});

import type { ReactNode } from "react";
import { PageHero } from "@/components/layout/page-hero";

type ErrorLayoutProps = {
    /** The status above the title, such as "Error 404". */
    label: string;
    title: string;
    lead: string;
    /** The way onward: links or buttons, the primary action first. */
    children: ReactNode;
};

/**
 * The page the not-found and error pages share: the status, the title, the
 * lead and the way onward, all in the hero. It renders inside the root
 * route, so the header and footer frame it.
 */
export function ErrorLayout({ label, title, lead, children }: ErrorLayoutProps) {
    return (
        // The hero ground runs on down to the footer: there is nothing below it.
        <main className="hero-ground pb-16">
            <PageHero note={label} title={title} lead={lead}>
                <div className="mt-8 flex flex-wrap gap-3">{children}</div>
            </PageHero>
        </main>
    );
}

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { PageHero } from "@/components/layout/page-hero";
import { shellContainer } from "@/components/layout/shell-container";

type LegalPageProps = {
    /** The "Last updated" line above the title, if the page has one. */
    updated?: string;
    title: string;
    intro: string;
    children: ReactNode;
};

/**
 * The layout of the About, Privacy and Terms pages: the date, the title and
 * the introduction in the hero, then the sections in a 720px column.
 */
export function LegalPage({ updated, title, intro, children }: LegalPageProps) {
    return (
        <main>
            <article>
                <PageHero note={updated} title={title} lead={intro} />
                <div className={cn(shellContainer, "py-14")}>
                    <div className="flex max-w-[720px] flex-col gap-12 text-lg leading-[1.6]">
                        {children}
                    </div>
                </div>
            </article>
        </main>
    );
}

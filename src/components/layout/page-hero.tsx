import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { shellContainer } from "@/components/layout/shell-container";

type PageHeroProps = {
    /** A line above the title that says something: a date, an error's status. */
    note?: string | undefined;
    title: string;
    lead?: string | undefined;
    /** What follows the lead, such as an error page's buttons. */
    children?: ReactNode;
};

/**
 * The top of every page but the game (docs/site-shell.md#the-hero): the title
 * on the hero ground, which runs on from the header across the whole width.
 */
export function PageHero({ note, title, lead, children }: PageHeroProps) {
    return (
        <div className="hero-ground">
            <div className={cn(shellContainer, "pt-8 pb-12 sm:pt-14 sm:pb-16")}>
                {note != null && (
                    <p className="mb-3 text-base text-muted-foreground">{note}</p>
                )}
                <h1 className="max-w-[10em] font-condensed text-[clamp(52px,8vw,104px)] leading-[0.88] font-extrabold tracking-[-0.015em] text-balance">
                    {title}
                </h1>
                {lead != null && (
                    <p className="mt-6 max-w-[34em] text-[19px] leading-normal text-muted-foreground sm:text-xl">
                        {lead}
                    </p>
                )}
                {children}
            </div>
        </div>
    );
}

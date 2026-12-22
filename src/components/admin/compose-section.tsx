import { useId } from "react";
import type { ReactNode } from "react";

type ComposeSectionProps = { title: string; children: ReactNode };

/** One part of the compose form, under its own heading. */
export function ComposeSection({ title, children }: ComposeSectionProps) {
    const titleId = useId();
    return (
        <section aria-labelledby={titleId} className="flex flex-col gap-4">
            <h3
                id={titleId}
                className="font-condensed text-[28px] leading-none font-bold"
            >
                {title}
            </h3>
            {children}
        </section>
    );
}

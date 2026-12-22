import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * shadcn/ui's field error, for one message; nothing without one. Not an
 * alert, as shadcn's is: several can show at once, and the form moves focus
 * to the first wrong field, whose `aria-describedby` reads its error.
 */
export function FieldError({ className, children, ...props }: ComponentProps<"p">) {
    return children == null ? null : (
        <p
            data-slot="field-error"
            className={cn(
                "text-[15px] leading-normal font-medium text-destructive",
                className,
            )}
            {...props}
        >
            {children}
        </p>
    );
}

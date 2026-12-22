import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui's label. Give it `htmlFor`, or put the control inside it. */
export function Label({ className, ...props }: ComponentProps<"label">) {
    return (
        // eslint-disable-next-line jsx-a11y/label-has-associated-control -- the caller names or nests the control
        <label
            data-slot="label"
            className={cn("text-base leading-snug font-medium", className)}
            {...props}
        />
    );
}

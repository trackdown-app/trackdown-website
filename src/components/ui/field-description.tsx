import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui's field description: a hint the control names in `aria-describedby`. */
export function FieldDescription({ className, ...props }: ComponentProps<"p">) {
    return (
        <p
            data-slot="field-description"
            className={cn(
                "text-[15px] leading-normal text-muted-foreground",
                className,
            )}
            {...props}
        />
    );
}

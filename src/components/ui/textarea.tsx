import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** shadcn/ui's textarea, dressed like `Input`. It grows with its text. */
export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
    return (
        <textarea
            data-slot="textarea"
            className={cn(
                "field-sizing-content min-h-24 w-full rounded-md border border-input bg-surface px-3 py-2.5 text-base text-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
                className,
            )}
            {...props}
        />
    );
}

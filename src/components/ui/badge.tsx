import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
    "inline-flex w-fit shrink-0 items-center rounded-full border border-transparent px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap",
    {
        variants: {
            variant: {
                default: "bg-primary text-primary-foreground",
                secondary: "bg-secondary text-secondary-foreground",
                outline: "border-input text-foreground",
            },
        },
        defaultVariants: { variant: "default" },
    },
);

/** shadcn/ui's badge, a plain `span` trimmed to three variants. */
export function Badge({
    className,
    variant,
    ...props
}: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
    return (
        <span
            data-slot="badge"
            className={cn(badgeVariants({ variant }), className)}
            {...props}
        />
    );
}

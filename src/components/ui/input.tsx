import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "@/lib/utils";

/**
 * shadcn/ui's input, sized to the site's 44px controls on the design's
 * surface. Focus shows the site-wide outline instead of shadcn's ring.
 */
export function Input({ className, ...props }: InputPrimitive.Props) {
    return (
        <InputPrimitive
            data-slot="input"
            className={cn(
                "h-11 w-full min-w-0 rounded-md border border-input bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
                className,
            )}
            {...props}
        />
    );
}

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** shadcn/ui's checkbox, 20px. Put it in a `Label`, which makes the whole row its target. */
export function Checkbox({ className, ...props }: CheckboxPrimitive.Root.Props) {
    return (
        <CheckboxPrimitive.Root
            data-slot="checkbox"
            className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-[5px] border-[1.5px] border-input bg-surface data-checked:bg-primary data-checked:text-primary-foreground",
                className,
            )}
            {...props}
        >
            <CheckboxPrimitive.Indicator data-slot="checkbox-indicator">
                <CheckIcon aria-hidden="true" className="size-3.5" strokeWidth={3} />
            </CheckboxPrimitive.Indicator>
        </CheckboxPrimitive.Root>
    );
}

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { cn } from "@/lib/utils";

/** shadcn/ui's radio button, 20px. Put it in a `Label`, which makes the whole row its target. */
export function RadioGroupItem<Value>({
    className,
    ...props
}: RadioPrimitive.Root.Props<Value>) {
    return (
        <RadioPrimitive.Root
            data-slot="radio-group-item"
            className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-input bg-surface data-checked:bg-primary",
                className,
            )}
            {...props}
        >
            <RadioPrimitive.Indicator
                data-slot="radio-group-indicator"
                className="size-2 rounded-full bg-primary-foreground"
            />
        </RadioPrimitive.Root>
    );
}

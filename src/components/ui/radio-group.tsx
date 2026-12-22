import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { cn } from "@/lib/utils";

/** shadcn/ui's radio group: its items below each other. */
export function RadioGroup<Value>({
    className,
    ...props
}: RadioGroupPrimitive.Props<Value>) {
    return (
        <RadioGroupPrimitive
            data-slot="radio-group"
            className={cn("grid w-full", className)}
            {...props}
        />
    );
}

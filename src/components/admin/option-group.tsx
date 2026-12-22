import { useId } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup } from "@/components/ui/radio-group";
import { RadioGroupItem } from "@/components/ui/radio-group-item";
import type { Choice } from "@/lib/admin/campaign-text";

type OptionGroupProps<Value extends string> = {
    legend: string;
    /** Hides the legend from sight where a heading already says the same. */
    legendHidden?: boolean;
    options: ReadonlyArray<Choice<Value>>;
    value: Value;
    onChange: (value: Value) => void;
};

/** One choice out of a few, as radio buttons under a legend. */
export function OptionGroup<Value extends string>({
    legend,
    legendHidden = false,
    options,
    value,
    onChange,
}: OptionGroupProps<Value>) {
    const legendId = useId();
    return (
        <div>
            <p
                id={legendId}
                className={legendHidden ? "sr-only" : "mb-1 text-base font-semibold"}
            >
                {legend}
            </p>
            <RadioGroup
                aria-labelledby={legendId}
                value={value}
                onValueChange={onChange}
            >
                {options.map((option) => (
                    <Label
                        key={option.value}
                        className="flex min-h-11 cursor-pointer items-center gap-3 font-normal"
                    >
                        <RadioGroupItem value={option.value} />
                        {option.label}
                    </Label>
                ))}
            </RadioGroup>
        </div>
    );
}

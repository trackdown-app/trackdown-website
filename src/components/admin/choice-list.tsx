import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { Choice } from "@/lib/admin/campaign-text";

type ChoiceListProps<Value extends string> = {
    legend: string;
    choices: ReadonlyArray<Choice<Value>>;
    chosen: ReadonlyArray<Value>;
    onChange: (chosen: ReadonlyArray<Value>) => void;
};

/** One list of the audience picker: any number of checkboxes under a legend. */
export function ChoiceList<Value extends string>({
    legend,
    choices,
    chosen,
    onChange,
}: ChoiceListProps<Value>) {
    return (
        <fieldset className="min-w-0">
            <legend className="mb-1 text-base font-semibold">{legend}</legend>
            <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                {choices.map(({ value, label }) => (
                    <Label
                        key={value}
                        className="flex min-h-11 cursor-pointer items-center gap-3 font-normal"
                    >
                        <Checkbox
                            checked={chosen.includes(value)}
                            onCheckedChange={(checked) => {
                                onChange(
                                    checked
                                        ? [...chosen, value]
                                        : chosen.filter((each) => each !== value),
                                );
                            }}
                        />
                        {label}
                    </Label>
                ))}
            </div>
        </fieldset>
    );
}

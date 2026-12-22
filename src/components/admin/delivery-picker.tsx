import { composeFieldId } from "@/components/admin/compose-field-id";
import { OptionGroup } from "@/components/admin/option-group";
import { SlotPreview } from "@/components/admin/slot-preview";
import { FieldDescription } from "@/components/ui/field-description";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { audienceOf, isWholeTime } from "@/lib/admin/compose-fields";
import type { ComposeFields } from "@/lib/admin/compose-fields";

type DeliveryPickerProps = {
    fields: ComposeFields;
    error: string | undefined;
    onChange: (
        fields: Partial<Pick<ComposeFields, "timing" | "time" | "ifPassed">>,
    ) => void;
};

const timings = [
    { value: "now", label: "Send now" },
    { value: "amsterdam", label: "At a date and time in Amsterdam" },
    { value: "local", label: "At a local time on each device" },
] as const;

const passedChoices = [
    { value: "skip", label: "Leave those devices out" },
    { value: "send", label: "Send to them right away" },
] as const;

/** When the notification goes out, with the moments a local time comes to. */
export function DeliveryPicker({ fields, error, onChange }: DeliveryPickerProps) {
    const { timing, time, ifPassed } = fields;
    const timeId = composeFieldId("time");
    return (
        <div className="flex flex-col gap-4">
            <OptionGroup
                legend="When it is sent"
                legendHidden
                options={timings}
                value={timing}
                onChange={(value) => {
                    onChange({ timing: value });
                }}
            />
            {timing !== "now" && (
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor={timeId}>
                        {timing === "amsterdam"
                            ? "Date and time in Amsterdam"
                            : "Date and time on each device"}
                    </Label>
                    <Input
                        id={timeId}
                        type="datetime-local"
                        value={time}
                        className="sm:max-w-72"
                        aria-required
                        aria-invalid={error != null}
                        aria-describedby={`${timeId}-hint ${timeId}-error`}
                        onValueChange={(value) => {
                            onChange({ time: value });
                        }}
                    />
                    <FieldDescription id={`${timeId}-hint`}>
                        {timing === "amsterdam"
                            ? "The same moment for everyone, whatever your own clock says."
                            : "Each device gets it when its own clock says this."}
                    </FieldDescription>
                    <FieldError id={`${timeId}-error`}>{error}</FieldError>
                </div>
            )}
            {timing === "local" && (
                <>
                    <OptionGroup
                        legend="Where this time has already passed"
                        options={passedChoices}
                        value={ifPassed}
                        onChange={(value) => {
                            onChange({ ifPassed: value });
                        }}
                    />
                    {isWholeTime(time) && (
                        <SlotPreview
                            localTime={time}
                            ifPassed={ifPassed}
                            audience={audienceOf(fields)}
                        />
                    )}
                </>
            )}
        </div>
    );
}

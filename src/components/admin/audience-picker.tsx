import { useQuery } from "@tanstack/react-query";
import { ChoiceList } from "@/components/admin/choice-list";
import { composeFieldId } from "@/components/admin/compose-field-id";
import { OptionGroup } from "@/components/admin/option-group";
import { FieldDescription } from "@/components/ui/field-description";
import { FieldError } from "@/components/ui/field-error";
import {
    countText,
    localeChoices,
    networkChoices,
    topicChoices,
} from "@/lib/admin/campaign-text";
import { audienceOf } from "@/lib/admin/compose-fields";
import type { ComposeFields } from "@/lib/admin/compose-fields";
import { audienceCountQueryOptions } from "@/lib/admin/notifications.queries";

type AudienceFields = Pick<
    ComposeFields,
    "audienceKind" | "topics" | "networks" | "locales"
>;

type AudiencePickerProps = {
    fields: AudienceFields;
    error: string | undefined;
    onChange: (fields: Partial<AudienceFields>) => void;
};

const kinds = [
    { value: "everyone", label: "Everyone with a topic on" },
    { value: "filtered", label: "Only some devices" },
] as const;

/** Who gets the notification, and how many devices that is right now. */
export function AudiencePicker({ fields, error, onChange }: AudiencePickerProps) {
    const audience = audienceOf(fields);
    const count = useQuery({
        ...audienceCountQueryOptions(audience ?? { kind: "everyone" }),
        enabled: audience != null,
    });
    let matching = "Counting devices…";
    if (audience == null) {
        matching = "Pick at least one below.";
    } else if (count.isError) {
        matching = `The devices could not be counted: ${count.error.message}.`;
    } else if (count.data != null) {
        matching = `${countText(count.data.total, "device")} ${count.data.total === 1 ? "matches" : "match"} right now.`;
    }

    return (
        // Focused when the audience is what is wrong with the form.
        <div
            id={composeFieldId("audience")}
            role="group"
            aria-label="Audience"
            aria-describedby={`${composeFieldId("audience")}-error`}
            tabIndex={-1}
            className="flex flex-col gap-4 rounded-sm"
        >
            <OptionGroup
                legend="Who gets it"
                legendHidden
                options={kinds}
                value={fields.audienceKind}
                onChange={(audienceKind) => {
                    onChange({ audienceKind });
                }}
            />
            {fields.audienceKind === "filtered" && (
                <>
                    <FieldDescription>
                        A device must match every list you use, with any one of its
                        choices.
                    </FieldDescription>
                    <ChoiceList
                        legend="Topics"
                        choices={topicChoices}
                        chosen={fields.topics}
                        onChange={(topics) => {
                            onChange({ topics });
                        }}
                    />
                    <ChoiceList
                        legend="Network they play"
                        choices={networkChoices}
                        chosen={fields.networks}
                        onChange={(networks) => {
                            onChange({ networks });
                        }}
                    />
                    <ChoiceList
                        legend="App language"
                        choices={localeChoices}
                        chosen={fields.locales}
                        onChange={(locales) => {
                            onChange({ locales });
                        }}
                    />
                </>
            )}
            <FieldError id={`${composeFieldId("audience")}-error`}>
                {error}
            </FieldError>
            <p role="status" className="text-base font-semibold">
                {matching}
            </p>
        </div>
    );
}

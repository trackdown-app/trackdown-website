import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { flushSync } from "react-dom";
import { AudiencePicker } from "@/components/admin/audience-picker";
import { composeFieldId } from "@/components/admin/compose-field-id";
import { ComposeSection } from "@/components/admin/compose-section";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { ContentTabs } from "@/components/admin/content-tabs";
import { DeliveryPicker } from "@/components/admin/delivery-picker";
import { TestSend } from "@/components/admin/test-send";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field-description";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { audienceText, countText, deliveryText } from "@/lib/admin/campaign-text";
import {
    campaignInputOf,
    emptyFields,
    firstError,
    localeOfError,
} from "@/lib/admin/compose-fields";
import type { ComposeErrors, ComposeFields } from "@/lib/admin/compose-fields";
import { createCampaignFn } from "@/lib/admin/notifications.functions";
import {
    audienceCountQueryOptions,
    campaignsQueryOptions,
} from "@/lib/admin/notifications.queries";
import type { CreateCampaignInput } from "@/lib/push/campaign-schemas";
import type { Locale } from "@/paraglide/runtime";

const formId = "compose";

/**
 * Composes a notification: its text per language, who gets it, the page it
 * opens and when it goes out, a test to one device, and then, once
 * confirmed, sending or scheduling it (docs/admin.md#notifications).
 */
export function ComposeForm() {
    const queryClient = useQueryClient();
    const [fields, setFields] = useState<ComposeFields>(emptyFields);
    const [errors, setErrors] = useState<ComposeErrors>({});
    const [locale, setLocale] = useState<Locale>("en");
    /** What the dialog asks about: the form as it was when it was sent off. */
    const [confirming, setConfirming] = useState<CreateCampaignInput | null>(null);
    /** The one asked about last, so the dialog keeps its text while it closes. */
    const [asked, setAsked] = useState<CreateCampaignInput | null>(null);
    const create = useMutation({
        mutationFn: (data: CreateCampaignInput) => createCampaignFn({ data }),
        onSuccess: () => {
            setConfirming(null);
            setFields(emptyFields);
            setLocale("en");
        },
        // Also after an error: the answer may be lost and the campaign made.
        // Not returned: "Done" would wait until the list is read.
        onSettled: () => {
            void queryClient.invalidateQueries({
                queryKey: campaignsQueryOptions().queryKey,
            });
        },
    });
    // On only while the dialog is open, so opening it counts again when the
    // last count is old.
    const count = useQuery({
        ...audienceCountQueryOptions(asked?.audience ?? { kind: "everyone" }),
        enabled: confirming != null,
    });
    const now = asked?.delivery.mode === "instant" && asked.delivery.at == null;

    function change(changed: Partial<ComposeFields>): void {
        const next = { ...fields, ...changed };
        setFields(next);
        // Once the form was refused, each fix clears its own error; typing
        // adds none.
        if (firstError(errors) != null) {
            // The token is not one of these fields: its error stays until the
            // token itself changes.
            const { token } = errors;
            const left = campaignInputOf(next, Date.now()).errors;
            setErrors({
                ...Object.fromEntries(
                    Object.entries(left).filter(([key]) => key in errors),
                ),
                ...(token == null ? {} : { token }),
            });
        }
        create.reset();
    }

    /** Shows `found` and moves to the first wrong field, opening its tab. */
    function showErrors(found: ComposeErrors): void {
        const first = firstError(found);
        flushSync(() => {
            setErrors(found);
            const errorLocale = first == null ? null : localeOfError(first);
            if (errorLocale != null) {
                setLocale(errorLocale);
            }
        });
        if (first != null) {
            document.getElementById(composeFieldId(first))?.focus();
        }
    }

    const linkId = composeFieldId("link");
    return (
        <div className="flex flex-col gap-10">
            <form
                id={formId}
                noValidate
                className="flex flex-col gap-10"
                onSubmit={(event) => {
                    event.preventDefault();
                    const { value, errors: found } = campaignInputOf(
                        fields,
                        Date.now(),
                    );
                    showErrors(found);
                    if (value != null) {
                        create.reset();
                        setAsked(value);
                        setConfirming(value);
                    }
                }}
            >
                <ComposeSection title="Text">
                    <ContentTabs
                        content={fields.content}
                        errors={errors}
                        locale={locale}
                        onLocaleChange={setLocale}
                        onChange={(content) => {
                            change({ content });
                        }}
                    />
                </ComposeSection>
                <ComposeSection title="Audience">
                    <AudiencePicker
                        fields={fields}
                        error={errors.audience}
                        onChange={change}
                    />
                </ComposeSection>
                <ComposeSection title="Link">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor={linkId}>Page it opens</Label>
                        <Input
                            id={linkId}
                            value={fields.link}
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            maxLength={200}
                            aria-required
                            aria-invalid={errors.link != null}
                            aria-describedby={`${linkId}-hint ${linkId}-error`}
                            onValueChange={(link) => {
                                change({ link });
                            }}
                        />
                        <FieldDescription id={`${linkId}-hint`}>
                            A path on the site, such as /ret or /nl/archief/150. The
                            app opens it when the notification is tapped.
                        </FieldDescription>
                        <FieldError id={`${linkId}-error`}>{errors.link}</FieldError>
                    </div>
                </ComposeSection>
                <ComposeSection title="Delivery">
                    <DeliveryPicker
                        fields={fields}
                        error={errors.time}
                        onChange={change}
                    />
                </ComposeSection>
            </form>
            <ComposeSection title="Test it first">
                <TestSend
                    fields={fields}
                    locale={locale}
                    error={errors.token}
                    onErrors={showErrors}
                    onTokenChange={() => {
                        setErrors(({ token: _fixed, ...others }) => others);
                    }}
                />
            </ComposeSection>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-rule pt-6">
                <Button type="submit" form={formId} size="lg">
                    {fields.timing === "now" ? "Send now…" : "Schedule…"}
                </Button>
                <p role="status" className="text-base">
                    {create.isSuccess &&
                        "Done. Follow it in the list of notifications below."}
                </p>
            </div>
            <ConfirmDialog
                open={confirming != null}
                title={now ? "Send it now?" : "Schedule it?"}
                confirmLabel={now ? "Send now" : "Schedule"}
                pending={create.isPending}
                error={
                    create.isError
                        ? `It did not work: ${create.error.message}. Look at the list of notifications before you try again: it may have been made.`
                        : null
                }
                onConfirm={() => {
                    if (confirming != null) {
                        create.mutate(confirming);
                    }
                }}
                onClose={() => {
                    setConfirming(null);
                }}
            >
                {asked != null && (
                    <>
                        <p className="font-semibold">{asked.content.en.title}</p>
                        <p className="whitespace-pre-line">
                            {asked.content.en.body}
                        </p>
                        <p className="text-muted-foreground">
                            {audienceText(asked.audience)}
                            {count.data != null &&
                                `: ${countText(count.data.total, "device")} right now`}
                            .
                        </p>
                        <p className="text-muted-foreground">
                            {deliveryText(asked.delivery)}. Opens {asked.link}
                        </p>
                    </>
                )}
            </ConfirmDialog>
        </div>
    );
}

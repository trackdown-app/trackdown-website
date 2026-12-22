import { FieldDescription } from "@/components/ui/field-description";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { TabsList } from "@/components/ui/tabs-list";
import { TabsTrigger } from "@/components/ui/tabs-trigger";
import { localeNames } from "@/lib/admin/campaign-text";
import { composeLocales } from "@/lib/admin/compose-fields";
import type { ComposeErrors, ComposeFields } from "@/lib/admin/compose-fields";
import { composeFieldId } from "@/components/admin/compose-field-id";
import { Textarea } from "@/components/ui/textarea";
import { campaignTextLimits } from "@/lib/push/campaign-schemas";
import type { Locale } from "@/paraglide/runtime";

type ContentTabsProps = {
    content: ComposeFields["content"];
    errors: ComposeErrors;
    /** The language whose tab is open. */
    locale: Locale;
    onLocaleChange: (locale: Locale) => void;
    onChange: (content: ComposeFields["content"]) => void;
};

/**
 * The title and message per language, a tab each. The hidden panels stay in
 * the page, so the form can open a tab and focus the wrong field in it.
 */
export function ContentTabs({
    content,
    errors,
    locale: openLocale,
    onLocaleChange,
    onChange,
}: ContentTabsProps) {
    return (
        <Tabs
            value={openLocale}
            onValueChange={(value) => {
                const next = composeLocales.find((locale) => locale === value);
                if (next != null) {
                    onLocaleChange(next);
                }
            }}
            className="flex flex-col gap-4"
        >
            <TabsList aria-label="Language">
                {composeLocales.map((locale) => (
                    <TabsTrigger key={locale} value={locale}>
                        {localeNames[locale]}
                    </TabsTrigger>
                ))}
            </TabsList>
            {composeLocales.map((locale) => {
                const { title, body } = content[locale];
                const titleId = composeFieldId(`title-${locale}`);
                const bodyId = composeFieldId(`body-${locale}`);
                const titleError = errors[`title-${locale}`];
                const bodyError = errors[`body-${locale}`];
                return (
                    <TabsContent
                        key={locale}
                        value={locale}
                        keepMounted
                        className="flex flex-col gap-4 rounded-sm data-hidden:hidden"
                    >
                        <FieldDescription>
                            {locale === "en"
                                ? "Required. Every language you leave empty gets this text."
                                : `Leave empty to send the English text to devices in ${localeNames[locale]}.`}
                        </FieldDescription>
                        <div className="flex flex-col gap-1.5">
                            <Label htmlFor={titleId}>Title</Label>
                            <Input
                                id={titleId}
                                lang={locale}
                                value={title}
                                maxLength={campaignTextLimits.title}
                                autoComplete="off"
                                aria-required={locale === "en"}
                                aria-invalid={titleError != null}
                                aria-describedby={`${titleId}-error`}
                                onValueChange={(value) => {
                                    onChange({
                                        ...content,
                                        [locale]: { title: value, body },
                                    });
                                }}
                            />
                            <FieldError id={`${titleId}-error`}>
                                {titleError}
                            </FieldError>
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <Label htmlFor={bodyId}>Message</Label>
                            <Textarea
                                id={bodyId}
                                lang={locale}
                                value={body}
                                maxLength={campaignTextLimits.body}
                                aria-required={locale === "en"}
                                aria-invalid={bodyError != null}
                                aria-describedby={`${bodyId}-count ${bodyId}-error`}
                                onChange={(event) => {
                                    onChange({
                                        ...content,
                                        [locale]: {
                                            title,
                                            body: event.target.value,
                                        },
                                    });
                                }}
                            />
                            <FieldDescription id={`${bodyId}-count`}>
                                {`${body.length} of ${campaignTextLimits.body} characters. A phone shows about four lines.`}
                            </FieldDescription>
                            <FieldError id={`${bodyId}-error`}>
                                {bodyError}
                            </FieldError>
                        </div>
                    </TabsContent>
                );
            })}
        </Tabs>
    );
}

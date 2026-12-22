import { useMutation } from "@tanstack/react-query";
import { composeFieldId } from "@/components/admin/compose-field-id";
import { OptionGroup } from "@/components/admin/option-group";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field-description";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { localeNames } from "@/lib/admin/campaign-text";
import { testInputOf } from "@/lib/admin/compose-fields";
import type { ComposeErrors, ComposeFields } from "@/lib/admin/compose-fields";
import { sendTestNotificationFn } from "@/lib/admin/notifications.functions";
import { useTestDevice } from "@/lib/admin/use-test-device";
import type {
    TestNotificationInput,
    TestNotificationResult,
} from "@/lib/push/campaign-schemas";
import type { Locale } from "@/paraglide/runtime";

type TestSendProps = {
    fields: ComposeFields;
    /** The language of the open tab, which is the one sent. */
    locale: Locale;
    error: string | undefined;
    /** Shows what is wrong with the form instead of sending. */
    onErrors: (errors: ComposeErrors) => void;
    /** The token was edited, so what was wrong with it may be fixed. */
    onTokenChange: () => void;
};

const builds = [
    { value: "production", label: "TestFlight or App Store" },
    { value: "development", label: "Debug build from Xcode" },
] as const;

function resultText(result: TestNotificationResult): string {
    if (result.outcome === "sent") {
        return "Apple took the test. It should show on your device in a moment.";
    }
    return result.outcome === "invalid-token"
        ? `Apple does not know this token (${result.reason}). Check the token and the build.`
        : `The test was not sent (${result.reason}).`;
}

/**
 * Sends the open tab's text to one device, before the notification goes to
 * everyone (docs/admin.md#test-send). The token is kept in this browser. A
 * form of its own, so Enter in the token field sends the test and not the
 * notification.
 */
export function TestSend({
    fields,
    locale,
    error,
    onErrors,
    onTokenChange,
}: TestSendProps) {
    const [device, setDevice] = useTestDevice();
    const test = useMutation({
        mutationFn: (data: TestNotificationInput) =>
            sendTestNotificationFn({ data }),
    });
    const tokenId = composeFieldId("token");
    const text = fields.content[locale];
    const sentLocale = text.title.trim() === "" ? "en" : locale;

    return (
        <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
                event.preventDefault();
                const { value, errors } = testInputOf(fields, device, locale);
                onErrors(errors);
                if (value == null) {
                    test.reset();
                } else if (!test.isPending) {
                    test.mutate(value);
                }
            }}
        >
            <div className="flex flex-col gap-1.5">
                <Label htmlFor={tokenId}>Device token</Label>
                <Input
                    id={tokenId}
                    value={device.token}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={200}
                    aria-invalid={error != null}
                    aria-describedby={`${tokenId}-hint ${tokenId}-error`}
                    onValueChange={(token) => {
                        setDevice({ ...device, token: token.trim() });
                        onTokenChange();
                    }}
                />
                <FieldDescription id={`${tokenId}-hint`}>
                    The APNs token of your own phone, in hex. Saved in this browser
                    only.
                </FieldDescription>
                <FieldError id={`${tokenId}-error`}>{error}</FieldError>
            </div>
            <OptionGroup
                legend="The app on that device"
                options={builds}
                value={device.environment}
                onChange={(environment) => {
                    setDevice({ ...device, environment });
                }}
            />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button
                    type="submit"
                    variant="outline"
                    disabled={test.isPending}
                    focusableWhenDisabled
                >
                    {test.isPending
                        ? "Sending the test…"
                        : `Send a test in ${localeNames[sentLocale]}`}
                </Button>
                <p role="status" className="text-base">
                    {test.data != null && resultText(test.data)}
                    {test.isError && `The test was not sent: ${test.error.message}.`}
                </p>
            </div>
        </form>
    );
}

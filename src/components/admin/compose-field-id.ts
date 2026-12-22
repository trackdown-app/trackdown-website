import type { ComposeErrorKey } from "@/lib/admin/compose-fields";

/**
 * The element id of the compose form's field for `key`, so the form can
 * focus the first wrong one. The page has one compose form.
 */
export function composeFieldId(key: ComposeErrorKey): string {
    return `compose-${key}`;
}

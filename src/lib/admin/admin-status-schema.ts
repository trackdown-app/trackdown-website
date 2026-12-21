import { z } from "@/lib/zod";

// What the admin page reads. Holds no server code, so the page's component
// and the server function share it.

/** The admin page's state for this browser. */
export type AdminStatus =
    | { state: "off" }
    | { state: "signed-out" }
    | { state: "signed-in"; login: string; dev: boolean };

/** Why the last sign-in or sign-out did not work, from `/admin?error=…`. */
export const signInErrorSchema = z.enum([
    "denied",
    "failed",
    "unavailable",
    "server",
    "signout",
]);

export type SignInErrorCode = z.infer<typeof signInErrorSchema>;

/** The admin page's search: an unknown `error` is dropped, not an error page. */
export const adminSearchSchema = z.object({
    error: signInErrorSchema.optional().catch(undefined),
});

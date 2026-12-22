import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { shellContainer } from "@/components/layout/shell-container";
import { textLink } from "@/components/legal/text-link";
import type { AdminStatus, SignInErrorCode } from "@/lib/admin/admin-status-schema";

type AdminPageProps = {
    status: AdminStatus;
    error?: SignInErrorCode | undefined;
};

const errorText: Record<SignInErrorCode, string> = {
    denied: "That GitHub account is not allowed into the admin area.",
    failed: "Signing in with GitHub did not work. Try again.",
    unavailable: "GitHub sign-in is not configured on this deployment.",
    server: "Signing in did not finish because of a server problem. Try again.",
    signout: "Signing out did not finish because of a server problem. Try again.",
};

/**
 * Whether to show `error`: a sign-out error only to a signed-in admin, who
 * is still signed in because of it; a sign-in error only to anyone else.
 */
function showError(error: SignInErrorCode, status: AdminStatus): boolean {
    return (error === "signout") === (status.state === "signed-in");
}

/**
 * The admin area's page (docs/admin.md). The design draws no board for it,
 * and only the site's maintainers see it, so it is in English whatever the
 * site's language, marked as such for screen readers. Sign-in is a plain
 * link and sign-out a plain form: both are server routes that answer with
 * a redirect, so they work before hydration.
 */
export function AdminPage({ status, error }: AdminPageProps) {
    return (
        <main lang="en" className={cn(shellContainer, "pt-10 pb-16")}>
            <div className="flex max-w-[720px] flex-col gap-6 text-lg leading-[1.6]">
                <h1 className="font-condensed text-[clamp(44px,7vw,72px)] leading-[0.95] font-extrabold tracking-[-0.01em]">
                    Admin
                </h1>
                {error != null && showError(error, status) && (
                    <p role="alert" className="text-destructive">
                        {errorText[error]}
                    </p>
                )}
                {status.state === "off" && (
                    <p className="text-muted-foreground">
                        The admin area is off on this deployment: it needs Redis,
                        which only Production has.
                    </p>
                )}
                {status.state === "signed-out" && (
                    <p>
                        <a
                            href="/admin/login"
                            className={buttonVariants({ size: "lg" })}
                        >
                            Sign in with GitHub
                        </a>
                    </p>
                )}
                {status.state === "signed-in" && (
                    <>
                        <p>
                            Signed in as{" "}
                            <strong className="font-semibold">
                                {status.dev ? status.login : `@${status.login}`}
                            </strong>
                            {status.dev && " (local development sign-in)"}.
                        </p>
                        <p>
                            <Link to="/admin/notifications" className={textLink}>
                                Push notifications
                            </Link>
                        </p>
                        <form method="post" action="/admin/logout">
                            <Button type="submit" variant="outline">
                                Sign out
                            </Button>
                        </form>
                    </>
                )}
            </div>
        </main>
    );
}

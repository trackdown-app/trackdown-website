import { Link } from "@tanstack/react-router";
import { CampaignList } from "@/components/admin/campaign-list";
import { ComposeForm } from "@/components/admin/compose-form";
import { PageHero } from "@/components/layout/page-hero";
import { shellContainer } from "@/components/layout/shell-container";
import { textLink } from "@/components/legal/text-link";
import { cn } from "@/lib/utils";

/**
 * The admin's push notifications (docs/admin.md#notifications): compose one
 * and follow the ones made. The design draws no board for it. In English
 * whatever the site's language, like `AdminPage`.
 */
export function NotificationsPage() {
    return (
        <main lang="en">
            <PageHero title="Push notifications" />
            <div className={cn(shellContainer, "py-12")}>
                <div className="flex max-w-[720px] flex-col gap-14 text-base leading-[1.5]">
                    <p>
                        <Link to="/admin" className={textLink}>
                            Admin
                        </Link>
                    </p>
                    <section
                        aria-labelledby="new-notification"
                        className="flex flex-col gap-8"
                    >
                        <h2
                            id="new-notification"
                            className="font-condensed text-[40px] leading-none font-extrabold"
                        >
                            New notification
                        </h2>
                        <ComposeForm />
                    </section>
                    <CampaignList />
                </div>
            </div>
        </main>
    );
}

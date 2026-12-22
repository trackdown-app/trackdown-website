// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
    RouterProvider,
    createMemoryHistory,
    createRootRoute,
    createRouter,
} from "@tanstack/react-router";
import {
    act,
    cleanup,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationsPage } from "@/components/admin/notifications-page";
import {
    cancelCampaignFn,
    createCampaignFn,
    getAudienceCountFn,
    getCampaignsFn,
    sendTestNotificationFn,
} from "@/lib/admin/notifications.functions";
import { makingMs } from "@/lib/admin/notifications.queries";
import { testDeviceKey } from "@/lib/admin/use-test-device";
import type { Campaign } from "@/lib/push/campaign-schemas";

vi.mock("@/lib/admin/notifications.functions", () => ({
    getCampaignsFn: vi.fn(),
    getAudienceCountFn: vi.fn(),
    createCampaignFn: vi.fn(),
    cancelCampaignFn: vi.fn(),
    sendTestNotificationFn: vi.fn(),
}));

const scheduled: Campaign = {
    id: "0f4d3f0e-7a1c-4f5e-9d4e-2a7b1c9d8e01",
    content: { en: { title: "Rotterdam is here", body: "Play the metro" } },
    audience: { kind: "everyone" },
    link: "/ret",
    delivery: { mode: "instant", at: "2099-12-25T08:00:00.000Z" },
    createdBy: "octo",
    createdAt: Date.parse("2026-12-24T08:00:00.000Z"),
    status: "scheduled",
    sentCount: 0,
    failedCount: 0,
    slots: [{ at: Date.parse("2099-12-25T08:00:00.000Z"), state: "pending" }],
};
const sent: Campaign = {
    ...scheduled,
    id: "0f4d3f0e-7a1c-4f5e-9d4e-2a7b1c9d8e02",
    content: { en: { title: "Hello", body: "From before" } },
    delivery: { mode: "instant" },
    status: "sent",
    sentCount: 1234,
    failedCount: 5,
};

let campaigns: Array<Campaign>;

beforeEach(() => {
    campaigns = [scheduled, sent];
    vi.mocked(getCampaignsFn).mockImplementation(() => Promise.resolve(campaigns));
    vi.mocked(getAudienceCountFn).mockResolvedValue({
        total: 12,
        zones: [
            { zone: "Asia/Tokyo", devices: 2 },
            { zone: "Europe/Amsterdam", devices: 10 },
        ],
    });
    vi.mocked(createCampaignFn).mockResolvedValue(scheduled);
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useRealTimers();
    window.localStorage.clear();
});

async function renderPage() {
    const router = createRouter({
        routeTree: createRootRoute({ component: NotificationsPage }),
        history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    await act(async () => {
        render(
            <QueryClientProvider client={client}>
                <RouterProvider router={router} />
            </QueryClientProvider>,
        );
        await Promise.resolve();
    });
    await screen.findByText("12 devices match right now.");
    return userEvent.setup();
}

/** A text field of the open tab: the closed tabs' fields are only hidden. */
function field(name: string) {
    return screen.getByRole("textbox", { name });
}

describe("NotificationsPage", () => {
    it("asks before it sends, and sends what was written", async () => {
        const user = await renderPage();
        await user.type(field("Title"), "Hi");
        await user.type(field("Message"), "There");
        await user.click(screen.getByRole("button", { name: "Send now…" }));

        const dialog = await screen.findByRole("alertdialog", {
            name: "Send it now?",
        });
        expect(dialog.textContent).toContain("12 devices right now");
        expect(createCampaignFn).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole("button", { name: "Send now" }));

        expect(createCampaignFn).toHaveBeenCalledTimes(1);
        expect(createCampaignFn).toHaveBeenCalledWith({
            data: {
                content: { en: { title: "Hi", body: "There" } },
                audience: { kind: "everyone" },
                link: "/",
                delivery: { mode: "instant" },
            },
        });
        await waitFor(() => {
            expect(screen.queryByRole("alertdialog")).toBeNull();
        });
        expect(field("Title")).toHaveProperty("value", "");
    });

    it("keeps the dialog and the form when it fails", async () => {
        vi.mocked(createCampaignFn).mockRejectedValue(new Error("no queue"));
        const user = await renderPage();
        await user.type(field("Title"), "Hi");
        await user.type(field("Message"), "There");
        await user.click(screen.getByRole("button", { name: "Send now…" }));
        await user.click(await screen.findByRole("button", { name: "Send now" }));

        expect((await screen.findByRole("alert")).textContent).toContain("no queue");
        await user.click(screen.getByRole("button", { name: "Go back" }));
        await waitFor(() => {
            expect(screen.queryByRole("alertdialog")).toBeNull();
        });
        expect(field("Title")).toHaveProperty("value", "Hi");
    });

    it("opens the tab of the first wrong field and focuses it", async () => {
        const user = await renderPage();
        await user.type(field("Title"), "Hi");
        await user.type(field("Message"), "There");
        await user.click(screen.getByRole("tab", { name: "German" }));
        await user.type(field("Title"), "Hallo");
        await user.click(screen.getByRole("tab", { name: "English" }));

        await user.click(screen.getByRole("button", { name: "Send now…" }));

        expect(
            screen
                .getByRole("tab", { name: "German" })
                .getAttribute("aria-selected"),
        ).toBe("true");
        const message = field("Message");
        expect(document.activeElement).toBe(message);
        expect(message.getAttribute("aria-invalid")).toBe("true");
        expect(screen.getByText("Write a message.")).toBeDefined();
        expect(screen.queryByRole("alertdialog")).toBeNull();

        await user.type(message, "Servus");
        expect(screen.queryByText("Write a message.")).toBeNull();
    });

    it("counts the audience picked", async () => {
        const user = await renderPage();
        await user.click(screen.getByRole("radio", { name: "Only some devices" }));
        expect(screen.getByText("Pick at least one below.")).toBeDefined();

        await user.click(screen.getByRole("checkbox", { name: "News" }));
        await user.click(screen.getByRole("checkbox", { name: "Belgium" }));

        await waitFor(() => {
            expect(getAudienceCountFn).toHaveBeenLastCalledWith({
                data: { kind: "filtered", topics: ["news"], networks: ["be"] },
            });
        });
    });

    it("previews a local time's moments and marks the passed ones", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-12-24T02:00:00.000Z"));
        const user = await renderPage();
        await user.click(
            screen.getByRole("radio", { name: "At a local time on each device" }),
        );
        const time = screen.getByLabelText("Date and time on each device");
        await user.type(time, "2026-12-24T09:00");

        const rows = within(
            screen.getByRole("list", { name: "Moments with devices" }),
        ).getAllByRole("listitem");
        expect(rows).toHaveLength(2);
        expect(rows[0]?.textContent).toContain("Thu 24 Dec 2026, 01:00");
        expect(rows[0]?.textContent).toContain("Passed: left out2 devicesTokyo");
        expect(rows[1]?.textContent).toContain(
            "Thu 24 Dec 2026, 09:0010 devicesAmsterdam",
        );
        await user.click(
            screen.getByRole("radio", { name: "Send to them right away" }),
        );
        expect(rows[0]?.textContent).toContain("Passed: sent right away");
    });

    it("sends a test to the token saved in this browser", async () => {
        window.localStorage.setItem(
            testDeviceKey,
            JSON.stringify({ token: "a".repeat(64), environment: "development" }),
        );
        vi.mocked(sendTestNotificationFn).mockResolvedValue({
            outcome: "invalid-token",
            reason: "BadDeviceToken",
        });
        const user = await renderPage();
        await user.type(field("Title"), "Hi");
        await user.type(field("Message"), "There");
        await user.click(
            screen.getByRole("button", { name: "Send a test in English" }),
        );

        expect(sendTestNotificationFn).toHaveBeenCalledWith({
            data: {
                deviceToken: "a".repeat(64),
                environment: "development",
                locale: "en",
                content: { en: { title: "Hi", body: "There" } },
                link: "/",
            },
        });
        expect(await screen.findByText(/does not know this token/)).toBeDefined();
        expect(createCampaignFn).not.toHaveBeenCalled();
    });

    it("keeps the token's error until the token changes", async () => {
        const user = await renderPage();
        await user.click(
            screen.getByRole("button", { name: "Send a test in English" }),
        );
        expect(screen.getByText(/^Paste the device token/)).toBeDefined();

        await user.type(field("Title"), "Hi");
        expect(screen.queryByText("Write a title.")).toBeNull();
        expect(screen.getByText(/^Paste the device token/)).toBeDefined();

        await user.type(field("Device token"), "a");
        expect(screen.queryByText(/^Paste the device token/)).toBeNull();
        expect(screen.getByText("Write a message.")).toBeDefined();
    });

    it("counts again when the dialog opens with an old count", async () => {
        const user = await renderPage();
        await user.type(field("Title"), "Hi");
        await user.type(field("Message"), "There");
        vi.mocked(getAudienceCountFn).mockResolvedValue({ total: 20, zones: [] });
        await user.click(screen.getByRole("button", { name: "Send now…" }));

        const dialog = await screen.findByRole("alertdialog");
        await waitFor(() => {
            expect(dialog.textContent).toContain("20 devices right now");
        });
    });

    it("counts only the last of several quick choices", async () => {
        const user = await renderPage();
        vi.mocked(getAudienceCountFn).mockClear();
        await user.click(screen.getByRole("radio", { name: "Only some devices" }));
        await user.click(screen.getByRole("checkbox", { name: "News" }));
        await user.click(screen.getByRole("checkbox", { name: "Belgium" }));

        await screen.findByText("12 devices match right now.");
        expect(getAudienceCountFn).toHaveBeenCalledTimes(1);
    });

    it("shows a new draft as being made, and an old one as not finished", async () => {
        campaigns = [
            { ...scheduled, status: "draft", createdAt: Date.now() },
            { ...sent, status: "draft", createdAt: Date.now() - makingMs },
        ];
        await renderPage();

        expect(screen.getByText("Being made")).toBeDefined();
        expect(screen.getByText("Not finished")).toBeDefined();
        expect(screen.getAllByRole("button", { name: /^Cancel/ })).toHaveLength(1);
    });

    it("moves focus to the heading before the list is read again", async () => {
        const user = await renderPage();
        vi.mocked(cancelCampaignFn).mockResolvedValue({
            ...scheduled,
            status: "cancelled",
        });
        // The list never answers.
        vi.mocked(getCampaignsFn).mockReturnValue(new Promise(() => {}));
        await user.click(screen.getByRole("button", { name: /^Cancel/ }));
        await user.click(
            await screen.findByRole("button", { name: "Cancel notification" }),
        );

        await waitFor(() => {
            expect(document.activeElement?.textContent).toBe("Notifications");
        });
        expect(screen.getByText("Cancelled: Rotterdam is here.")).toBeDefined();
    });

    it("lists the counts, and cancels only what is still open", async () => {
        const user = await renderPage();
        expect(screen.getByText("1,234 sent, 5 failed")).toBeDefined();
        const buttons = screen.getAllByRole("button", { name: /^Cancel/ });
        expect(buttons.map(({ textContent }) => textContent)).toEqual([
            "Cancel Rotterdam is here",
        ]);
        const cancelled: Campaign = { ...scheduled, status: "cancelled" };
        vi.mocked(cancelCampaignFn).mockImplementation(() => {
            campaigns = [cancelled, sent];
            return Promise.resolve(cancelled);
        });

        const [button] = buttons;
        if (button == null) {
            throw new Error("no cancel button");
        }
        await user.click(button);
        await user.click(
            await screen.findByRole("button", { name: "Cancel notification" }),
        );

        expect(cancelCampaignFn).toHaveBeenCalledWith({
            data: { id: scheduled.id },
        });
        expect(
            await screen.findByText("Nothing is waiting to be sent."),
        ).toBeDefined();
        await waitFor(() => {
            expect(document.activeElement?.textContent).toBe("Notifications");
        });
    });
});

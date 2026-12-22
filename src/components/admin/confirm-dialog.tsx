import type { ReactNode } from "react";
import {
    AlertDialog,
    AlertDialogClose,
    AlertDialogDescription,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AlertDialogContent } from "@/components/ui/alert-dialog-content";
import { Button } from "@/components/ui/button";

type ConfirmDialogProps = {
    open: boolean;
    title: string;
    /** What will happen, read out with the title. */
    children: ReactNode;
    confirmLabel: string;
    /** Whether the action is under way: the dialog then stays open. */
    pending: boolean;
    /** Why the last try failed, or `null`. */
    error: string | null;
    onConfirm: () => void;
    onClose: () => void;
    /** Where focus goes on closing; by default, back to what opened it. */
    finalFocus?: () => HTMLElement | boolean;
};

/**
 * Asks before something that reaches players' phones or cannot be undone.
 * In English like the rest of the admin area, and marked so, since it is
 * rendered outside the page's `main`.
 */
export function ConfirmDialog({
    open,
    title,
    children,
    confirmLabel,
    pending,
    error,
    onConfirm,
    onClose,
    finalFocus = () => true,
}: ConfirmDialogProps) {
    return (
        <AlertDialog
            open={open}
            onOpenChange={(next) => {
                if (!next && !pending) {
                    onClose();
                }
            }}
        >
            <AlertDialogContent lang="en" finalFocus={finalFocus}>
                <AlertDialogTitle className="font-condensed text-[32px] leading-tight font-bold">
                    {title}
                </AlertDialogTitle>
                <AlertDialogDescription
                    render={<div />}
                    className="flex flex-col gap-2 text-base leading-normal wrap-anywhere"
                >
                    {children}
                </AlertDialogDescription>
                {error != null && (
                    <p role="alert" className="text-base text-destructive">
                        {error}
                    </p>
                )}
                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                    <AlertDialogClose
                        disabled={pending}
                        render={<Button variant="outline" />}
                    >
                        Go back
                    </AlertDialogClose>
                    <Button
                        onClick={onConfirm}
                        disabled={pending}
                        focusableWhenDisabled
                    >
                        {pending ? "Working…" : confirmLabel}
                    </Button>
                </div>
            </AlertDialogContent>
        </AlertDialog>
    );
}

import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";

/**
 * shadcn/ui's alert dialog (base-vega), split one part per file and trimmed
 * to the parts the admin's `ConfirmDialog` uses: this root, its close,
 * title and description, and `AlertDialogContent`. A click outside does not
 * close it.
 */
export const AlertDialog = AlertDialogPrimitive.Root;

export const AlertDialogClose = AlertDialogPrimitive.Close;

export const AlertDialogTitle = AlertDialogPrimitive.Title;

export const AlertDialogDescription = AlertDialogPrimitive.Description;

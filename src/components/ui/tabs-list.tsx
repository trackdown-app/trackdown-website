import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cn } from "@/lib/utils";

/** shadcn/ui's tab list: the tabs in one tinted bar, equally wide. */
export function TabsList({ className, ...props }: TabsPrimitive.List.Props) {
    return (
        <TabsPrimitive.List
            data-slot="tabs-list"
            className={cn("flex w-full gap-1 rounded-lg bg-muted p-1", className)}
            {...props}
        />
    );
}

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cn } from "@/lib/utils";

/** shadcn/ui's tab, 44px high; the open one is filled like a main button. */
export function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
    return (
        <TabsPrimitive.Tab
            data-slot="tabs-trigger"
            className={cn(
                "inline-flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-md px-2 text-base font-medium text-muted-foreground transition-colors hover:text-foreground data-active:bg-primary data-active:text-primary-foreground",
                className,
            )}
            {...props}
        />
    );
}

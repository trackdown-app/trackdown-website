import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";

/**
 * shadcn/ui's tabs (base-vega), split one part per file and trimmed to the
 * horizontal, filled list: this root and the panel, `TabsList` and
 * `TabsTrigger`.
 */
export const Tabs = TabsPrimitive.Root;

export const TabsContent = TabsPrimitive.Panel;

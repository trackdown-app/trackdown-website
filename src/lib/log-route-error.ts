import { createIsomorphicFn } from "@tanstack/react-start";
import { errorAttributes } from "@/lib/logging/attributes";
import { createLogger } from "@/lib/logging/logger";

/**
 * Logs an error a route threw while the server rendered it through the
 * structured server logger, which strips raw messages and stacks. In the
 * browser it does nothing: React already reports the error in the console.
 */
export const logRouteError = createIsomorphicFn().server((error: unknown) => {
    createLogger("server").error("Route render failed", errorAttributes(error));
});

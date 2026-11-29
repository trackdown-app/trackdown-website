import {
    createCsrfMiddleware,
    createMiddleware,
    createStart,
} from "@tanstack/react-start";
import { serverFunctionSpan } from "@/lib/logging/server-function-span";

const maxServerFnBytes = 32_768;

/**
 * Rejects oversized `/_serverFn/*` requests at request ingress, before Start
 * parses their JSON or FormData payload.
 */
const serverFnBodyLimit = createMiddleware().server(({ request, next }) => {
    const pathname = new URL(request.url).pathname.replace(
        /^\/(?:en|de|fr)(?=\/|$)/,
        "",
    );
    if (pathname.startsWith("/_serverFn/")) {
        const declared = request.headers.get("Content-Length");
        if (
            declared != null &&
            /^\d+$/.test(declared.trim()) &&
            Number(declared.trim()) > maxServerFnBytes
        ) {
            return new Response("Payload Too Large", {
                status: 413,
                headers: { "Cache-Control": "no-store" },
            });
        }
    }
    return next();
});

export const startInstance = createStart(() => ({
    // Defining start.ts replaces Start's default options; preserve its CSRF check.
    requestMiddleware: [
        createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === "serverFn" }),
        serverFnBodyLimit,
    ],
    functionMiddleware: [serverFunctionSpan],
}));

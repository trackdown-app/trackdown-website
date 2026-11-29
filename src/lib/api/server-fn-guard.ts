import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import {
    apiReadRateLimit,
    gameRateLimit,
    guardGameRequest,
    isServerFnRequest,
    revealRateLimit,
} from "@/lib/api/request-guard";

/**
 * Function middlewares that enforce cross-origin and rate-limit guards BEFORE
 * `.validator()` runs on direct `/_serverFn/...` HTTP calls. Internal SSR
 * loader invocations share the outer document request (which may carry
 * `Sec-Fetch-Site: cross-site` from an external link) and skip these HTTP RPC
 * guards. Each calls `createMiddleware().server(...)` directly so TanStack
 * Start strips the server-only imports from client bundles.
 */
export const guessGuardMiddleware = createMiddleware({
    type: "function",
}).server(({ next }) => {
    let request: Request;
    try {
        request = getRequest();
    } catch {
        return next();
    }
    if (isServerFnRequest(request)) {
        guardGameRequest(request, [gameRateLimit]);
    }
    return next();
});

export const revealGuardMiddleware = createMiddleware({
    type: "function",
}).server(({ next }) => {
    let request: Request;
    try {
        request = getRequest();
    } catch {
        return next();
    }
    if (isServerFnRequest(request)) {
        guardGameRequest(request, [revealRateLimit, gameRateLimit]);
    }
    return next();
});

export const readGuardMiddleware = createMiddleware({
    type: "function",
}).server(({ next }) => {
    let request: Request;
    try {
        request = getRequest();
    } catch {
        return next();
    }
    if (isServerFnRequest(request)) {
        guardGameRequest(request, [apiReadRateLimit]);
    }
    return next();
});

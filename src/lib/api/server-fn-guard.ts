import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import {
    apiReadRateLimit,
    gameRateLimit,
    guardGameRequest,
    revealRateLimit,
} from "@/lib/api/request-guard";

/**
 * Function middlewares that enforce cross-origin and rate-limit guards BEFORE
 * `.validator()` runs. Each calls `createMiddleware().server(...)` directly so
 * TanStack Start's compiler strips the server-only imports from client bundles.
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
    guardGameRequest(request, [gameRateLimit]);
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
    guardGameRequest(request, [gameRateLimit, revealRateLimit]);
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
    guardGameRequest(request, [apiReadRateLimit]);
    return next();
});

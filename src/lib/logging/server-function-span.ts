import { isNotFound, isRedirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ApiError } from "@/lib/api/api-error";
import {
    errorAttributes,
    functionNameSchema,
    operationAttributes,
} from "@/lib/logging/attributes";
import { createLogger } from "@/lib/logging/logger";
import { withSpan } from "@/lib/logging/tracing";
import { annotateRequest, requestLogContext } from "@/lib/logging/request-metadata";

const log = createLogger("api");

/**
 * Keeps intentional router control-flow and `ApiError` intact, while replacing
 * unexpected server errors (file paths, loader failures, stacks) with a safe
 * generic `ApiError` before TanStack Start serializes them to the browser.
 */
function sanitizeServerFnError(error: unknown): unknown {
    if (error instanceof ApiError || isNotFound(error) || isRedirect(error)) {
        return error;
    }
    log.error("API operation failed", errorAttributes(error));
    return new ApiError("internal_error", "Something went wrong on the server");
}

/** All server functions, including calls from SSR loaders; never record results. */
export const serverFunctionSpan = createMiddleware({ type: "function" }).server(
    ({ next, serverFnMeta, data }) => {
        const parsed = functionNameSchema.safeParse(serverFnMeta.name);
        const name = parsed.success ? parsed.data : "unknown";
        if (requestLogContext.getStore()?.["request.kind"] === "server-function") {
            annotateRequest({ "code.function.name": name });
            trace.getActiveSpan()?.setAttribute("code.function.name", name);
        }
        annotateRequest(operationAttributes(data));
        return withSpan(
            `server function ${name}`,
            {
                attributes: {
                    "code.function.name": name,
                    ...operationAttributes(data),
                },
            },
            async (span) => {
                let result: Awaited<ReturnType<typeof next>>;
                try {
                    result = await next();
                } catch (error) {
                    if (isNotFound(error) || isRedirect(error)) {
                        throw error;
                    }
                    if (error instanceof ApiError) {
                        throw error;
                    }
                    log.error("API operation failed", errorAttributes(error));
                    throw new ApiError(
                        "internal_error",
                        "Something went wrong on the server",
                    );
                }
                // Start returns caught handler errors on next() as well as throws.
                if ("error" in result && result.error != null) {
                    span.setAttributes(errorAttributes(result.error));
                    span.setStatus({ code: SpanStatusCode.ERROR });
                    return {
                        ...result,
                        error: sanitizeServerFnError(result.error),
                    };
                }
                if ("result" in result) {
                    span.setAttributes(operationAttributes(result.result));
                    annotateRequest(operationAttributes(result.result));
                }
                span.setAttribute("trackdown.outcome", "ok");
                return result;
            },
        );
    },
);

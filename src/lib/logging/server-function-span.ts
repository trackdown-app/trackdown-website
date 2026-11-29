import { isNotFound, isRedirect } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { z } from "@/lib/zod";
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
 * TanStack Start's Standard Schema validator throws `new Error(JSON.stringify(issues, null, 2))`.
 * Recognize both direct ZodErrors and those serialized issue arrays so invalid
 * web inputs map cleanly to `invalid_input` instead of flooding `internal_error` logs.
 */
function isValidationError(error: unknown): boolean {
    if (error instanceof z.ZodError) {
        return true;
    }
    if (!(error instanceof Error) || !error.message.trimStart().startsWith("[")) {
        return false;
    }
    try {
        const parsed: unknown = JSON.parse(error.message);
        return (
            Array.isArray(parsed) &&
            parsed.length > 0 &&
            parsed.every(
                (item) =>
                    typeof item === "object" &&
                    item != null &&
                    "message" in item &&
                    typeof item.message === "string",
            )
        );
    } catch {
        return false;
    }
}

/**
 * Keeps intentional router control-flow and `ApiError` intact, maps validator
 * rejections to `invalid_input` without error-level logs, and replaces
 * unexpected server errors with a generic `internal_error` before Start
 * serializes them to the browser.
 */
function sanitizeServerFnError(error: unknown): unknown {
    if (error instanceof ApiError || isNotFound(error) || isRedirect(error)) {
        return error;
    }
    if (isValidationError(error)) {
        return new ApiError("invalid_input", "Invalid input");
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
                    const sanitized = sanitizeServerFnError(error);
                    if (sanitized instanceof Error) {
                        throw sanitized;
                    }
                    throw new ApiError(
                        "internal_error",
                        "Something went wrong on the server",
                    );
                }
                // Start returns caught handler errors on next() as well as throws.
                if ("error" in result && result.error != null) {
                    const sanitized = sanitizeServerFnError(result.error);
                    span.setAttributes(errorAttributes(sanitized));
                    span.setStatus({ code: SpanStatusCode.ERROR });
                    return { ...result, error: sanitized };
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

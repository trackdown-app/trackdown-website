import { logs, SeverityNumber } from "@opentelemetry/api";
import { safeAttributes } from "@/lib/logging/attributes";
import type { TelemetryAttributes } from "@/lib/logging/attributes";

type Level = "info" | "warn" | "error";
type Scope = "server" | "http" | "api" | "push" | "admin" | "console";
type Message =
    | "Server started"
    | "Server started; console only"
    | "Request completed"
    | "Request failed"
    | "API operation failed"
    | "API client refused"
    | "API cross-origin refused"
    | "API rate limit exceeded"
    | "API App Attest verification failed"
    | "TRACKDOWN_CLIENT_KEYS is not set; every REST call is refused"
    | "Push device store failed"
    | "Push campaign store failed"
    | "Push campaign queue failed"
    | "Push campaign unqueue failed"
    | "Push campaign arm failed"
    | "Push campaign slot missed"
    | "Push campaign call refused"
    | "APNs request failed"
    | "APNs key is invalid"
    | "Admin signed in"
    | "Admin sign-in refused"
    | "Admin sign-in failed"
    | "Admin request refused"
    | "Admin request failed"
    | "Route render failed"
    | "Console warning; details suppressed"
    | "Console error; details suppressed"
    | "Telemetry export failed";

type Output = Pick<Console, Level>;

declare global {
    var trackdownConsoleOutput: Output | undefined;
}

export function consoleOutput(): Output {
    return globalThis.trackdownConsoleOutput ?? console;
}

/** Fixed application messages and approved request details, including on the console. */
export function createLogger(scope: Scope) {
    function write(
        level: Level,
        message: Message,
        attributes: TelemetryAttributes = {},
        request = false,
    ) {
        const approved = safeAttributes(attributes);
        const body = request ? requestMessage(approved) : message;
        consoleOutput()[level](`[${scope}] ${body}`, approved);
        logs.getLogger(scope).emit({
            severityText: level,
            severityNumber: {
                info: SeverityNumber.INFO,
                warn: SeverityNumber.WARN,
                error: SeverityNumber.ERROR,
            }[level],
            body,
            attributes: approved,
        });
    }
    return {
        info: (message: Message, attributes?: TelemetryAttributes) =>
            write("info", message, attributes),
        warn: (message: Message, attributes?: TelemetryAttributes) =>
            write("warn", message, attributes),
        error: (message: Message, attributes?: TelemetryAttributes) =>
            write("error", message, attributes),
        request: (level: Level, attributes: TelemetryAttributes) =>
            write(level, "Request completed", attributes, true),
    };
}

/** Only validated operational values enter the access-log message. */
function requestMessage(attributes: TelemetryAttributes): string {
    const method = attributes["http.request.method"] ?? "OTHER";
    const target =
        attributes["code.function.name"] ?? attributes["http.route"] ?? "unknown";
    const status = attributes["http.response.status_code"] ?? "failed";
    const duration = attributes["http.server.request.duration_ms"];
    const network = attributes["trackdown.network"];
    const number = attributes["trackdown.puzzle.number"];
    return `${method} ${target} ${status}${duration == null ? "" : ` (${Math.round(duration)} ms)`}${network == null ? "" : ` network=${network}`}${number == null ? "" : ` puzzle=${number}`}`;
}

/** Framework errors can embed input or game files. Suppress all original arguments. */
export function installConsoleBridge(): void {
    if (globalThis.trackdownConsoleOutput != null) return;
    globalThis.trackdownConsoleOutput = {
        info: console.info.bind(console),
        warn: console.warn.bind(console),
        error: console.error.bind(console),
    };
    const log = createLogger("console");
    console.warn = () => log.warn("Console warning; details suppressed");
    console.error = () => log.error("Console error; details suppressed");
}

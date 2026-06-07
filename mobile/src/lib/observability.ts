import { Platform } from "react-native";

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://127.0.0.1:8000";
const REPORTING_ENABLED =
  (process.env.EXPO_PUBLIC_ERROR_REPORTING_ENABLED ?? "true").trim().toLowerCase() !== "false";

type ErrorContext = Record<string, unknown>;

let installed = false;

export function createRequestId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeError(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message, stack: error.stack };
  }
  if (typeof error === "string") {
    return { message: error };
  }
  try {
    return { message: JSON.stringify(error) };
  } catch {
    return { message: "Bilinmeyen hata" };
  }
}

function scrubContext(context: ErrorContext): ErrorContext {
  const sensitive = ["authorization", "token", "password", "secret", "key"];
  return Object.fromEntries(
    Object.entries(context).map(([key, value]) => [
      key,
      sensitive.some((part) => key.toLowerCase().includes(part)) ? "[REDACTED]" : value,
    ]),
  );
}

export function captureException(error: unknown, context: ErrorContext = {}): void {
  const normalized = normalizeError(error);
  const safeContext = {
    platform: Platform.OS,
    appEnv: process.env.EXPO_PUBLIC_APP_ENV ?? "development",
    ...scrubContext(context),
  };

  if (__DEV__) {
    console.warn("[observability]", normalized.message, safeContext);
  }

  if (!REPORTING_ENABLED) return;

  void fetch(`${API_URL}/client-errors`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Request-ID": createRequestId(),
    },
    body: JSON.stringify({
      source: "mobile",
      message: normalized.message,
      stack: normalized.stack,
      context: safeContext,
    }),
  }).catch((reportError) => {
    if (__DEV__) {
      const message = reportError instanceof Error ? reportError.message : String(reportError);
      console.warn(`[observability] client error report failed: ${message}`);
    }
  });
}

export function installGlobalErrorHandlers(): void {
  if (installed) return;
  installed = true;

  const errorUtils = (globalThis as typeof globalThis & {
    ErrorUtils?: {
      getGlobalHandler?: () => (error: Error, isFatal?: boolean) => void;
      setGlobalHandler?: (handler: (error: Error, isFatal?: boolean) => void) => void;
    };
  }).ErrorUtils;

  const previousHandler = errorUtils?.getGlobalHandler?.();
  errorUtils?.setGlobalHandler?.((error, isFatal) => {
    captureException(error, { area: "global", isFatal: Boolean(isFatal) });
    previousHandler?.(error, isFatal);
  });

  const rejectionHandlers = globalThis as typeof globalThis & {
    addEventListener?: (type: string, handler: (event: PromiseRejectionEvent) => void) => void;
  };
  rejectionHandlers.addEventListener?.("unhandledrejection", (event) => {
    captureException(event.reason, { area: "unhandledrejection" });
  });
}

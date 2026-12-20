import type { NormalizedError } from "../../../shared/errorReport/error";

const EXTENSION_SOURCE = /(?:chrome|moz|safari|safari-web|ms-browser)-extension:\/\//i;
const RESIZE_OBSERVER_NOISE = /ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)/i;
const EXTENSION_NOISE = /Extension context invalidated/i;
const REQUEST_CANCELLED = /abort|cancel/i;

export type IgnoreContext = {
  /** Script URL the browser attributed the error to. */
  filename?: string;
  /** The failure came from an API request rather than from code. */
  isRequest?: boolean;
  offline?: boolean;
};

/** Errors that are noise, not bugs: nothing the app can fix and nothing worth a Discord ping. */
export function shouldIgnoreError(error: Pick<NormalizedError, "name" | "message" | "stack">, context: IgnoreContext = {}): boolean {
  if (RESIZE_OBSERVER_NOISE.test(error.message)) return true;
  if (EXTENSION_NOISE.test(error.message)) return true;
  if (EXTENSION_SOURCE.test(error.stack ?? "") || EXTENSION_SOURCE.test(context.filename ?? "")) return true;
  if (error.name === "AbortError") return true;
  if (context.isRequest) {
    if (REQUEST_CANCELLED.test(error.message)) return true;
    if (context.offline) return true;
  }
  return false;
}

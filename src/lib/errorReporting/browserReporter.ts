import { normalizeError } from "../../../shared/errorReport/error";
import { createFloodControl, incidentKey } from "../../../shared/errorReport/flood";
import {
  APP_NAME,
  clipDiagnostics,
  LIMITS,
  sanitizeDiagnostics,
  type Diagnostics,
  type ReportRequest,
} from "../../../shared/errorReport/schema";
import { clip, scrubUrl } from "../../../shared/errorReport/scrub";
import { createUuid } from "../../../shared/errorReport/uuid";
import { createBreadcrumbBuffer, type BreadcrumbDetail } from "./breadcrumbs";
import { BUILD_INFO, type BuildInfo } from "./buildInfo";
import { shouldIgnoreError } from "./ignore";

export const ERROR_REPORT_ENDPOINT = "/api/error-report";
export const BROWSER_MAX_PER_MINUTE = 5;

export type BrowserReportOutcome = "sent" | "ignored" | "duplicate" | "rate-limited" | "failed";

export type ReportContext = {
  /** Set when the failure is an API request that never got a response. */
  request?: ReportRequest;
  /** Script URL the browser attributed the error to. */
  filename?: string;
  /** React's component stack, for error boundaries. */
  componentStack?: string;
};

export type BrowserReporterOptions = {
  now?: () => number;
  /** Transport for reports. Deliberately plain fetch, never the instrumented one. */
  send?: typeof fetch;
  /** The fetch the app's API client uses; `reporter.fetch` wraps it. */
  fetch?: typeof fetch;
  build?: BuildInfo;
};

// Read from the global at call time so test doubles and polyfills are honoured.
const lateFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

// Pre-scrub clip: bounds the work done on pathological input without cutting valid-length values.
const preClip = (value: string, limit: number) => clip(value, limit * 3);

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function methodOf(input: RequestInfo | URL, init?: RequestInit): string {
  const method = init?.method ?? (typeof input === "object" && "method" in input ? input.method : undefined);
  return (method ?? "GET").toUpperCase();
}

function describeRequest(input: RequestInfo | URL, init?: RequestInit): { url: string; method: string } | null {
  try {
    return { url: scrubUrl(urlOf(input)), method: methodOf(input, init) };
  } catch {
    return null;
  }
}

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function createBrowserReporter(options: BrowserReporterOptions = {}) {
  const now = options.now ?? Date.now;
  const send = options.send ?? lateFetch;
  const appFetch = options.fetch ?? lateFetch;
  const build = options.build ?? BUILD_INFO;

  const sessionId = createUuid();
  const startedAt = now();
  const buffer = createBreadcrumbBuffer({ now });
  const flood = createFloodControl({ maxPerMinute: BROWSER_MAX_PER_MINUTE, now });
  const pathname = () => (typeof window === "undefined" ? "/" : scrubUrl(window.location.pathname) || "/");
  let currentRoute = pathname();
  let previousRoute: string | null = null;

  function buildDiagnostics(error: ReturnType<typeof normalizeError>, context: ReportContext): Diagnostics {
    const { breadcrumbs, omitted } = buffer.snapshot();
    const hasWindow = typeof window !== "undefined";
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    const stack = [error.stack, context.componentStack ? `Component stack:${context.componentStack}` : undefined]
      .filter(Boolean)
      .join("\n\n");

    const diagnostics: Diagnostics = {
      diagnosticVersion: 1,
      kind: "browser",
      incidentId: createUuid(),
      sessionId,
      occurredAt: new Date(now()).toISOString(),
      build: build.sha,
      environment: build.environment,
      source: `${APP_NAME}-ui`,
      route: pathname(),
      previousRoute,
      name: preClip(error.name, LIMITS.name) || "Error",
      message: preClip(error.message, LIMITS.message),
      stack: stack ? preClip(stack, LIMITS.stack) : undefined,
      request: context.request,
      timeOnPageMs: Math.max(0, now() - startedAt),
      omittedBreadcrumbs: omitted,
      browser: nav ? preClip(nav.userAgent, LIMITS.userAgent) : undefined,
      platform: nav ? preClip((nav as { userAgentData?: { platform?: string } }).userAgentData?.platform ?? nav.platform ?? "", LIMITS.short) || undefined : undefined,
      viewport: hasWindow ? { width: Math.round(window.innerWidth), height: Math.round(window.innerHeight) } : undefined,
      visibility: typeof document !== "undefined" ? document.visibilityState : undefined,
      focused: typeof document !== "undefined" && typeof document.hasFocus === "function" ? document.hasFocus() : undefined,
      online: nav ? nav.onLine : undefined,
      breadcrumbs,
    };
    // Scrub first, then clip: scrubbing can lengthen text, and the server enforces the limits.
    return clipDiagnostics(sanitizeDiagnostics(diagnostics));
  }

  /** Reports an error. Resolves (never rejects) with what happened. */
  async function report(error: unknown, context: ReportContext = {}): Promise<BrowserReportOutcome> {
    let key: string | undefined;
    try {
      const normalized = normalizeError(error);
      if (
        shouldIgnoreError(normalized, {
          filename: context.filename,
          isRequest: context.request !== undefined,
          offline: isOffline(),
        })
      ) {
        return "ignored";
      }

      const diagnostics = buildDiagnostics(normalized, context);
      key = incidentKey(diagnostics);
      const verdict = flood.check(key);
      if (verdict !== "send") return verdict;

      const response = await send(ERROR_REPORT_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(diagnostics),
      });
      if (!response.ok) {
        flood.forget(key);
        return "failed";
      }
      return "sent";
    } catch {
      // Reporting must never throw, recurse or surface an error of its own.
      if (key) flood.forget(key);
      return "failed";
    }
  }

  function recordBreadcrumb(action: string, detail?: BreadcrumbDetail) {
    buffer.add(action, detail);
  }

  /** `fetch` for the app's API client: records a breadcrumb per request and reports network-level failures. */
  async function instrumentedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const described = describeRequest(input, init);
    // The reporter's own traffic is never tracked, so it cannot feed itself.
    if (!described || described.url.endsWith(ERROR_REPORT_ENDPOINT)) return appFetch(input, init);
    const { url, method } = described;

    const started = now();
    let response: Response;
    try {
      response = await appFetch(input, init);
    } catch (error) {
      const durationMs = Math.max(0, now() - started);
      const aborted = normalizeError(error).name === "AbortError" || init?.signal?.aborted === true;
      const offline = isOffline();
      const outcome = aborted ? "aborted" : offline ? "offline" : "network-error";
      recordBreadcrumb("request", { method, url, outcome, durationMs });
      if (!aborted && !offline) {
        // HTTP error responses are the server's to report; only failures it cannot see are reported here.
        void report(error, { request: { url, method, outcome: "network-error", durationMs } });
      }
      throw error;
    }
    recordBreadcrumb("request", {
      method,
      url,
      status: response.status,
      outcome: response.ok ? "ok" : "http-error",
      durationMs: Math.max(0, now() - started),
    });
    return response;
  }

  /** Attaches global listeners (errors, rejections, navigation, visibility, connectivity). Returns a cleanup. */
  function install(): () => void {
    if (typeof window === "undefined") return () => undefined;
    const cleanups: (() => void)[] = [];
    const listen = (target: EventTarget, type: string, handler: (event: Event) => void) => {
      target.addEventListener(type, handler);
      cleanups.push(() => target.removeEventListener(type, handler));
    };

    const noteNavigation = () => {
      const next = pathname();
      if (next !== currentRoute) previousRoute = currentRoute;
      currentRoute = next;
      recordBreadcrumb("navigation", { label: next });
    };
    const noteViewport = () => recordBreadcrumb("viewport", { label: `${Math.round(window.innerWidth)}x${Math.round(window.innerHeight)}` });

    currentRoute = pathname();
    recordBreadcrumb("navigation", { label: currentRoute });
    noteViewport();

    listen(window, "error", (event) => {
      const { error, message, filename } = event as ErrorEvent;
      void report(error ?? new Error(message || "Unknown error"), { filename });
    });
    listen(window, "unhandledrejection", (event) => {
      const { reason } = event as PromiseRejectionEvent;
      void report(reason ?? new Error("Unhandled promise rejection"));
    });
    listen(window, "popstate", noteNavigation);
    listen(window, "hashchange", noteNavigation);
    listen(window, "online", () => recordBreadcrumb("connectivity", { label: "online" }));
    listen(window, "offline", () => recordBreadcrumb("connectivity", { label: "offline" }));
    listen(window, "focus", () => recordBreadcrumb("focus", { label: "gained" }));
    listen(window, "blur", () => recordBreadcrumb("focus", { label: "lost" }));
    listen(window, "resize", noteViewport);
    listen(document, "visibilitychange", () => recordBreadcrumb("visibility", { label: document.visibilityState }));

    return () => cleanups.splice(0).forEach((cleanup) => cleanup());
  }

  return { report, install, fetch: instrumentedFetch, recordBreadcrumb, snapshot: buffer.snapshot };
}

export type BrowserReporter = ReturnType<typeof createBrowserReporter>;

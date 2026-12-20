import { createBrowserReporter, type BrowserReporter, type ReportContext } from "./browserReporter";

let reporter: BrowserReporter | undefined;

/** The app-wide reporter, created on first use. */
export function getBrowserReporter(): BrowserReporter {
  return (reporter ??= createBrowserReporter());
}

/** Starts listening for uncaught errors and unhandled rejections. Call once at startup. */
export function installErrorReporting(): () => void {
  return getBrowserReporter().install();
}

export function reportBrowserError(error: unknown, context?: ReportContext) {
  return getBrowserReporter().report(error, context);
}

/** Drop-in `fetch` that adds request breadcrumbs and reports network-level failures. */
export const trackedFetch: typeof fetch = (input, init) => getBrowserReporter().fetch(input, init);

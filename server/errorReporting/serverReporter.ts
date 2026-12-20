import { randomUUID } from "node:crypto";

import { resolveEnvironment, shortSha } from "../../shared/errorReport/buildInfo.js";
import { buildDiscordMessage } from "../../shared/errorReport/embed.js";
import { normalizeError } from "../../shared/errorReport/error.js";
import { createFloodControl, incidentKey } from "../../shared/errorReport/flood.js";
import { APP_NAME, clipDiagnostics, sanitizeDiagnostics, type Diagnostics } from "../../shared/errorReport/schema.js";
import { scrubString } from "../../shared/errorReport/scrub.js";
import { getWebhookUrl as defaultGetWebhookUrl } from "./config.js";
import { deliverToDiscord } from "./discord.js";

export const SERVER_MAX_PER_MINUTE = 20;

export type ServerIncident = {
  /** Present when an error escaped a handler; absent for a plain 5xx response. */
  error?: unknown;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
};

export type ReportOutcome = "sent" | "disabled" | "duplicate" | "rate-limited" | "failed";

type Env = Record<string, string | undefined>;

export type ServerReporterDeps = {
  getWebhookUrl?: () => string | null;
  fetch?: typeof fetch;
  now?: () => number;
  env?: () => Env;
  log?: (message: string) => void;
  randomId?: () => string;
};

/**
 * Database drivers (Drizzle) append the bound SQL parameters to error messages,
 * and those parameters are request-body data. Drop them, keeping the statement.
 * The parameters can span lines, so cut up to the next stack frame (or the end).
 */
function omitQueryParams(text: string): string {
  return text.replace(/\nparams:[\s\S]*?(?=\n\s+at |$)/g, "\nparams: [omitted]");
}

function buildDiagnostics(incident: ServerIncident, deps: Required<Pick<ServerReporterDeps, "now" | "env" | "randomId">>): Diagnostics {
  const env = deps.env();
  const hasError = incident.error !== undefined;
  const status = incident.status ?? 500;
  const path = incident.path ?? "/api";
  const normalized = hasError ? normalizeError(incident.error) : null;

  return {
    diagnosticVersion: 1,
    kind: hasError ? "server" : "api",
    incidentId: deps.randomId(),
    occurredAt: new Date(deps.now()).toISOString(),
    build: shortSha(env.VERCEL_GIT_COMMIT_SHA),
    environment: resolveEnvironment(env.VERCEL_ENV),
    source: `${APP_NAME}-api`,
    route: path,
    name: normalized?.name ?? "ApiError",
    message: normalized ? omitQueryParams(normalized.message) : `API responded with status ${status}.`,
    stack: normalized?.stack === undefined ? undefined : omitQueryParams(normalized.stack),
    status,
    details: hasError ? "Unhandled error in an API request handler." : "API returned a 5xx response.",
    request: {
      url: path,
      method: (incident.method ?? "GET").toUpperCase(),
      outcome: hasError ? "exception" : "http-error",
      status,
      durationMs: incident.durationMs,
    },
    breadcrumbs: [],
    omittedBreadcrumbs: 0,
  };
}

/**
 * Packages backend failures for Discord. `report` never throws: every failure is
 * caught and logged (scrubbed), so it can safely run after a response is sent.
 */
export function createServerReporter(deps: ServerReporterDeps = {}) {
  const now = deps.now ?? Date.now;
  const env = deps.env ?? (() => process.env);
  const log = deps.log ?? ((message: string) => console.error(message));
  const randomId = deps.randomId ?? randomUUID;
  const getWebhookUrl = deps.getWebhookUrl ?? defaultGetWebhookUrl;
  const flood = createFloodControl({ maxPerMinute: SERVER_MAX_PER_MINUTE, now });

  async function report(incident: ServerIncident): Promise<ReportOutcome> {
    let key: string | undefined;
    try {
      const webhookUrl = getWebhookUrl();
      if (!webhookUrl) return "disabled";

      const diagnostics = clipDiagnostics(sanitizeDiagnostics(buildDiagnostics(incident, { now, env, randomId })));
      key = incidentKey(diagnostics);
      const verdict = flood.check(key);
      if (verdict !== "send") return verdict;

      await deliverToDiscord(webhookUrl, buildDiscordMessage(diagnostics), { fetch: deps.fetch });
      return "sent";
    } catch (error) {
      if (key) flood.forget(key);
      try {
        log(`Error report delivery failed: ${scrubString(error instanceof Error ? error.message : "unknown error")}`);
      } catch {
        // Nothing left to do.
      }
      return "failed";
    }
  }

  return { report };
}

export const serverReporter = createServerReporter();

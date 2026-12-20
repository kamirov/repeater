import type { VercelRequest, VercelResponse } from "@vercel/node";

import { buildDiscordMessage } from "../../shared/errorReport/embed.js";
import { createFloodControl, createRateLimiter, incidentKey } from "../../shared/errorReport/flood.js";
import { browserReportSchema, clipDiagnostics, MAX_BODY_BYTES, sanitizeDiagnostics } from "../../shared/errorReport/schema.js";
import { scrubString } from "../../shared/errorReport/scrub.js";
import { getWebhookUrl as defaultGetWebhookUrl } from "./config.js";
import { deliverToDiscord } from "./discord.js";

export const ENDPOINT_MAX_PER_IP_PER_MINUTE = 10;
export const ENDPOINT_MAX_PER_MINUTE = 30;

export type ErrorReportEndpointDeps = {
  getWebhookUrl?: () => string | null;
  fetch?: typeof fetch;
  now?: () => number;
  log?: (message: string) => void;
};

function clientIp(request: VercelRequest): string {
  const forwarded = request.headers?.["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
  const real = request.headers?.["x-real-ip"];
  return first || (Array.isArray(real) ? real[0] : real) || request.socket?.remoteAddress || "unknown";
}

function bodyBytes(body: unknown): number {
  if (typeof body === "string") return Buffer.byteLength(body);
  if (Buffer.isBuffer(body)) return body.length;
  return Buffer.byteLength(JSON.stringify(body) ?? "");
}

/**
 * Handler for the intentionally unauthenticated `POST /api/error-report`.
 *
 * It answers with its own minimal responses rather than the app's regular error
 * handling, and the API wrapper never reports its failures, so a broken
 * reporter can never report itself recursively.
 */
export function createErrorReportEndpoint(deps: ErrorReportEndpointDeps = {}) {
  const now = deps.now ?? Date.now;
  const getWebhookUrl = deps.getWebhookUrl ?? defaultGetWebhookUrl;
  const log = deps.log ?? ((message: string) => console.error(message));
  const ipLimiter = createRateLimiter({ max: ENDPOINT_MAX_PER_IP_PER_MINUTE, windowMs: 60_000, now });
  const flood = createFloodControl({ maxPerMinute: ENDPOINT_MAX_PER_MINUTE, now });

  return async (request: VercelRequest, response: VercelResponse): Promise<void> => {
    const reply = (status: number, body: unknown) => {
      response.status(status).json(body);
    };
    try {
      if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        return reply(405, { error: { code: "METHOD_NOT_ALLOWED" } });
      }

      const webhookUrl = getWebhookUrl();
      if (!webhookUrl) return reply(503, { error: { code: "REPORTING_DISABLED" } });

      const declared = Number(request.headers?.["content-length"]);
      if ((Number.isFinite(declared) && declared > MAX_BODY_BYTES) || bodyBytes(request.body) > MAX_BODY_BYTES) {
        return reply(413, { error: { code: "PAYLOAD_TOO_LARGE" } });
      }

      let body: unknown = request.body;
      if (typeof body === "string") {
        try {
          body = JSON.parse(body) as unknown;
        } catch {
          return reply(400, { error: { code: "INVALID_REPORT", issues: [{ path: "", message: "Body is not valid JSON." }] } });
        }
      }
      const parsed = browserReportSchema.safeParse(body);
      if (!parsed.success) {
        return reply(400, {
          error: {
            code: "INVALID_REPORT",
            issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
          },
        });
      }

      // Never trust the browser's scrubbing: scrub again, then re-apply schema limits.
      const diagnostics = clipDiagnostics(sanitizeDiagnostics(parsed.data));
      const key = incidentKey(diagnostics);

      // Duplicates are answered first so they cannot consume the rate limits.
      const verdict = flood.check(key);
      if (verdict === "duplicate") return reply(202, { accepted: true, duplicate: true });
      if (verdict === "rate-limited") return reply(429, { error: { code: "RATE_LIMITED" } });
      if (!ipLimiter.take(clientIp(request))) {
        // Nothing was sent: refund the global slot so one noisy IP cannot starve everyone else.
        flood.cancel(key);
        return reply(429, { error: { code: "RATE_LIMITED" } });
      }

      try {
        await deliverToDiscord(webhookUrl, buildDiscordMessage(diagnostics), { fetch: deps.fetch });
      } catch (error) {
        flood.forget(key);
        log(`Error report delivery failed: ${scrubString(error instanceof Error ? error.message : "unknown error")}`);
        return reply(502, { error: { code: "DELIVERY_FAILED" } });
      }
      return reply(202, { accepted: true });
    } catch (error) {
      try {
        log(`Error report endpoint failed: ${scrubString(error instanceof Error ? error.message : "unknown error")}`);
      } catch {
        // ignore
      }
      return reply(500, { error: { code: "ENDPOINT_FAILED" } });
    }
  };
}

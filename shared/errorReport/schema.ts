import { z } from "zod";

import { clip, sanitizeValue } from "./scrub.js";

export const APP_NAME = "repeater";
export const MAX_BODY_BYTES = 256 * 1024;

/** Maximum lengths for every free-text field; reporters clip to these so output always validates. */
export const LIMITS = {
  build: 40,
  source: 40,
  name: 200,
  message: 2000,
  stack: 8000,
  route: 300,
  url: 300,
  label: 200,
  short: 100,
  userAgent: 300,
  details: 500,
  breadcrumbs: 200,
} as const;

const isoDate = z.iso.datetime({ offset: true });

export const breadcrumbSchema = z
  .object({
    at: isoDate,
    action: z.string().min(1).max(LIMITS.short),
    sequence: z.number().int().min(0),
    label: z.string().max(LIMITS.label).optional(),
    method: z.string().max(16).optional(),
    url: z.string().max(LIMITS.url).optional(),
    status: z.number().int().min(0).max(999).nullable().optional(),
    outcome: z.string().max(LIMITS.short).optional(),
    durationMs: z.number().min(0).optional(),
  })
  .strict();

export const requestSchema = z
  .object({
    url: z.string().max(LIMITS.url),
    method: z.string().max(16),
    outcome: z.string().max(LIMITS.short),
    status: z.number().int().min(0).max(999).nullable().optional(),
    durationMs: z.number().min(0).optional(),
  })
  .strict();

export const diagnosticsShape = {
  diagnosticVersion: z.literal(1),
  kind: z.enum(["browser", "api", "server"]),
  incidentId: z.uuid(),
  sessionId: z.uuid().optional(),
  occurredAt: isoDate,
  build: z.string().min(1).max(LIMITS.build),
  environment: z.enum(["prd", "preview", "dev"]),
  source: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).max(LIMITS.source),
  route: z.string().max(LIMITS.route),
  previousRoute: z.string().max(LIMITS.route).nullable().optional(),
  name: z.string().min(1).max(LIMITS.name),
  message: z.string().max(LIMITS.message),
  stack: z.string().max(LIMITS.stack).optional(),
  status: z.number().int().min(0).max(999).optional(),
  details: z.string().max(LIMITS.details).optional(),
  request: requestSchema.optional(),
  timeOnPageMs: z.number().min(0).optional(),
  omittedBreadcrumbs: z.number().int().min(0),
  browser: z.string().max(LIMITS.userAgent).optional(),
  platform: z.string().max(LIMITS.short).optional(),
  viewport: z
    .object({ width: z.number().int().min(0).max(100_000), height: z.number().int().min(0).max(100_000) })
    .strict()
    .optional(),
  visibility: z.string().max(20).optional(),
  focused: z.boolean().optional(),
  online: z.boolean().optional(),
  breadcrumbs: z.array(breadcrumbSchema).max(LIMITS.breadcrumbs),
} as const;

export const diagnosticsSchema = z.object({ ...diagnosticsShape }).strict();

/** What the unauthenticated endpoint accepts: browser reports only, from this app's UI. */
export const browserReportSchema = z
  .object({
    ...diagnosticsShape,
    diagnosticVersion: z.literal(1),
    kind: z.literal("browser"),
    source: z.literal(`${APP_NAME}-ui`),
  })
  .strict();

export type Diagnostics = z.infer<typeof diagnosticsSchema>;
export type Breadcrumb = z.infer<typeof breadcrumbSchema>;
export type ReportRequest = z.infer<typeof requestSchema>;

/** Scrubs every string and redacts sensitive keys; does not change length limits (see `clipDiagnostics`). */
export function sanitizeDiagnostics(diagnostics: Diagnostics): Diagnostics {
  return sanitizeValue(diagnostics) as Diagnostics;
}

const clipOptional = (value: string | undefined, max: number) => (value === undefined ? value : clip(value, max));

function clipBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  return {
    ...crumb,
    action: clip(crumb.action, LIMITS.short),
    label: clipOptional(crumb.label, LIMITS.label),
    method: clipOptional(crumb.method, 16),
    url: clipOptional(crumb.url, LIMITS.url),
    outcome: clipOptional(crumb.outcome, LIMITS.short),
  };
}

/** Clips every free-text field to its schema limit. Run after scrubbing, which can lengthen text. */
export function clipDiagnostics(d: Diagnostics): Diagnostics {
  return {
    ...d,
    build: clip(d.build, LIMITS.build),
    source: clip(d.source, LIMITS.source),
    route: clip(d.route, LIMITS.route),
    previousRoute: d.previousRoute == null ? d.previousRoute : clip(d.previousRoute, LIMITS.route),
    name: clip(d.name, LIMITS.name),
    message: clip(d.message, LIMITS.message),
    stack: clipOptional(d.stack, LIMITS.stack),
    details: clipOptional(d.details, LIMITS.details),
    browser: clipOptional(d.browser, LIMITS.userAgent),
    platform: clipOptional(d.platform, LIMITS.short),
    visibility: clipOptional(d.visibility, 20),
    request: d.request
      ? {
          ...d.request,
          url: clip(d.request.url, LIMITS.url),
          method: clip(d.request.method, 16),
          outcome: clip(d.request.outcome, LIMITS.short),
        }
      : undefined,
    breadcrumbs: d.breadcrumbs.map(clipBreadcrumb),
  };
}

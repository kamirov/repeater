import { describe, expect, it } from "vitest";

import { clipDiagnostics, diagnosticsSchema, LIMITS, MAX_BODY_BYTES, sanitizeDiagnostics } from "./schema";
import type { Diagnostics } from "./schema";

const base: Diagnostics = {
  diagnosticVersion: 1,
  kind: "browser",
  incidentId: "11111111-1111-4111-8111-111111111111",
  sessionId: "22222222-2222-4222-8222-222222222222",
  occurredAt: "2026-03-04T05:06:07.890Z",
  build: "abc1234",
  environment: "dev",
  source: "repeater-ui",
  route: "/",
  previousRoute: null,
  name: "Error",
  message: "boom",
  breadcrumbs: [],
  omittedBreadcrumbs: 0,
};

describe("diagnosticsSchema", () => {
  it("accepts a minimal report", () => {
    expect(diagnosticsSchema.safeParse(base).success).toBe(true);
  });

  it.each([
    ["unknown keys", { ...base, extra: 1 }],
    ["bad version", { ...base, diagnosticVersion: 2 }],
    ["bad kind", { ...base, kind: "other" }],
    ["bad environment", { ...base, environment: "staging" }],
    ["non-uuid incident", { ...base, incidentId: "nope" }],
    ["bad timestamp", { ...base, occurredAt: "yesterday" }],
    ["oversized message", { ...base, message: "x".repeat(LIMITS.message + 1) }],
    ["too many breadcrumbs", { ...base, breadcrumbs: Array.from({ length: 201 }, (_, i) => ({ at: base.occurredAt, action: "a", sequence: i })) }],
    ["unknown breadcrumb detail", { ...base, breadcrumbs: [{ at: base.occurredAt, action: "a", sequence: 0, body: "secret" }] }],
  ])("rejects %s", (_name, value) => {
    expect(diagnosticsSchema.safeParse(value).success).toBe(false);
  });
});

describe("sanitizeDiagnostics / clipDiagnostics", () => {
  it("scrubs free text, URLs and sensitive keys", () => {
    const out = sanitizeDiagnostics({
      ...base,
      message: "bad token=abc for a@b.co",
      stack: "at https://x.test/a.js?token=1:1:2",
      route: "/page?token=1#h",
      previousRoute: "/old?x=1",
      request: { url: "https://x.test/api/a?secret=1", method: "GET", outcome: "network-error" },
      breadcrumbs: [{ at: base.occurredAt, action: "request", sequence: 0, url: "/api/x?token=1", label: "password=1" }],
    });
    expect(JSON.stringify(out)).not.toMatch(/token=1|a@b\.co|secret=1|password=1|#h/);
    expect(out.route).toBe("/page");
    expect(out.request?.url).toBe("https://x.test/api/a");
  });

  it("clipping after scrubbing keeps expanded replacements within schema limits", () => {
    // "a@b.co" (6 chars) becomes "[email]" (7 chars); 2000 of them would overflow the limit without a final clip.
    const message = "a@b.co".repeat(Math.floor(LIMITS.message / 6));
    const out = clipDiagnostics(sanitizeDiagnostics({ ...base, message }));
    expect(out.message.length).toBeLessThanOrEqual(LIMITS.message);
    expect(diagnosticsSchema.safeParse(out).success).toBe(true);
  });

  it("a worst-case report fits the schema and the body cap", () => {
    const long = (n: number) => "x".repeat(n);
    const worst: Diagnostics = {
      ...base,
      name: long(LIMITS.name),
      message: long(LIMITS.message),
      stack: long(LIMITS.stack),
      route: "/" + long(LIMITS.route - 1),
      previousRoute: "/" + long(LIMITS.route - 1),
      browser: long(LIMITS.userAgent),
      platform: long(LIMITS.short),
      request: { url: "/" + long(LIMITS.url - 1), method: "DELETE", outcome: long(LIMITS.short), status: 599, durationMs: 1e9 },
      breadcrumbs: Array.from({ length: LIMITS.breadcrumbs }, (_, i) => ({
        at: base.occurredAt, action: long(LIMITS.short), sequence: i, label: long(LIMITS.label), method: "DELETE",
        url: "/" + long(LIMITS.url - 1), status: 599, outcome: long(LIMITS.short), durationMs: 1e9,
      })),
    };
    expect(diagnosticsSchema.safeParse(clipDiagnostics(worst)).success).toBe(true);
    expect(JSON.stringify(worst).length).toBeLessThan(MAX_BODY_BYTES);
  });
});

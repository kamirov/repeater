// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { createServerReporter } from "./serverReporter";

const WEBHOOK = "https://discord.com/api/webhooks/123456789/abc-DEF_ghi";

function setup(overrides: Partial<Parameters<typeof createServerReporter>[0]> = {}) {
  let now = 1_700_000_000_000;
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
  const log = vi.fn();
  const reporter = createServerReporter({
    getWebhookUrl: () => WEBHOOK,
    fetch: fetchMock as unknown as typeof fetch,
    now: () => now,
    env: () => ({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: "0123456789abcdef0123456789abcdef01234567" }),
    log,
    ...overrides,
  });
  return { reporter, fetchMock, log, advance: (ms: number) => (now += ms) };
}

async function sentDiagnostics(fetchMock: ReturnType<typeof setup>["fetchMock"], call = 0) {
  const form = (fetchMock.mock.calls[call][1] as RequestInit).body as FormData;
  const file = form.get("files[0]") as File;
  return {
    diagnostics: JSON.parse(await file.text()),
    payload: JSON.parse(form.get("payload_json") as string),
  };
}

describe("server reporter", () => {
  it("does nothing when the webhook is not configured", async () => {
    const { reporter, fetchMock } = setup({ getWebhookUrl: () => null });
    await expect(reporter.report({ method: "GET", path: "/api/state", status: 500 })).resolves.toBe("disabled");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a 5xx response as kind api with the failing request", async () => {
    const { reporter, fetchMock } = setup();
    await expect(reporter.report({ method: "post", path: "/api/styles", status: 503, durationMs: 42 })).resolves.toBe("sent");

    const { diagnostics, payload } = await sentDiagnostics(fetchMock);
    expect(diagnostics).toMatchObject({
      diagnosticVersion: 1,
      kind: "api",
      source: "repeater-api",
      environment: "prd",
      build: "0123456",
      route: "/api/styles",
      request: { url: "/api/styles", method: "POST", status: 503, outcome: "http-error", durationMs: 42 },
      breadcrumbs: [],
      omittedBreadcrumbs: 0,
    });
    expect(diagnostics.incidentId).toMatch(/^[0-9a-f-]{36}$/);
    expect(diagnostics.sessionId).toBeUndefined();
    const fields = Object.fromEntries(payload.embeds[0].fields.map((f: { name: string; value: string }) => [f.name, f.value]));
    expect(fields.Request).toBe("POST /api/styles -> 503");
    expect(fields["Recent actions"]).toBeUndefined();
  });

  it("reports an escaped error as kind server with a scrubbed message and stack", async () => {
    const { reporter, fetchMock } = setup({ env: () => ({ VERCEL_ENV: "preview" }) });
    const error = new TypeError("bad password=hunter2 for dancer@example.com");
    error.stack = "TypeError: bad\n    at run (https://app.test/api/x.js?token=abc:1:2)";

    await reporter.report({ error, method: "GET", path: "/api/state", status: 500 });

    const { diagnostics } = await sentDiagnostics(fetchMock);
    expect(diagnostics).toMatchObject({ kind: "server", name: "TypeError", status: 500, environment: "preview", build: "unknown" });
    const text = JSON.stringify(diagnostics);
    expect(text).not.toMatch(/hunter2|dancer@example\.com|token=abc/);
    expect(diagnostics.request.outcome).toBe("exception");
  });

  it("never forwards bound SQL parameters, which carry request-body data", async () => {
    const { reporter, fetchMock } = setup();
    const error = new Error(
      'Failed query: update "dance_styles" set "name" = $1, "description" = $2 where "id" = $3\nparams: My Private Style,notes about my partner,00000000-0000-4000-8000-000000000001',
    );
    await reporter.report({ error, method: "PATCH", path: "/api/styles/x", status: 500 });
    const { diagnostics, payload } = await sentDiagnostics(fetchMock);
    const everything = JSON.stringify([diagnostics, payload]);
    expect(everything).toContain('update \\"dance_styles\\"'); // the statement stays useful for debugging
    expect(everything).not.toMatch(/My Private Style|notes about my partner/);
    expect(diagnostics.message).toContain("params: [omitted]");
  });

  it("drops multi-line SQL parameters from the stack too, keeping the frames", async () => {
    const { reporter, fetchMock } = setup();
    const error = new Error("Failed query: insert into t values ($1)\nparams: first line\nsecret second line");
    error.stack = `Error: ${error.message}\n    at run (https://app.test/a.js:1:2)\n    at next (https://app.test/b.js:3:4)`;
    await reporter.report({ error, method: "POST", path: "/api/styles", status: 500 });
    const { diagnostics } = await sentDiagnostics(fetchMock);
    expect(JSON.stringify(diagnostics)).not.toMatch(/first line|second line/);
    expect(diagnostics.stack).toContain("at run (https://app.test/a.js:1:2)");
    expect(diagnostics.stack).toContain("at next (https://app.test/b.js:3:4)");
  });

  it("copes with non-Error throwables", async () => {
    const { reporter, fetchMock } = setup();
    await reporter.report({ error: "plain string failure", method: "GET", path: "/api/state", status: 500 });
    const { diagnostics } = await sentDiagnostics(fetchMock);
    expect(diagnostics.message).toBe("plain string failure");
    expect(diagnostics.name).toBeTruthy();
  });

  it("never throws or recurses when delivery fails, and logs without the webhook URL", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error(`connect failed to ${WEBHOOK}`);
    });
    const { reporter, log } = setup({ fetch: fetchMock as unknown as typeof fetch });
    await expect(reporter.report({ method: "GET", path: "/api/state", status: 500 })).resolves.toBe("failed");
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0][0])).not.toContain("abc-DEF_ghi");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("never throws when building the report fails", async () => {
    const { reporter } = setup({ getWebhookUrl: () => { throw new Error("config exploded"); } });
    await expect(reporter.report({ status: 500 })).resolves.toBe("failed");
  });

  it("suppresses identical incidents for 60 seconds, then reports again", async () => {
    const { reporter, fetchMock, advance } = setup();
    const incident = { method: "GET", path: "/api/state", status: 500 };
    expect(await reporter.report(incident)).toBe("sent");
    expect(await reporter.report(incident)).toBe("duplicate");
    advance(61_000);
    expect(await reporter.report(incident)).toBe("sent");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rate-limits distinct incidents to 20 per minute without letting duplicates count", async () => {
    const { reporter, fetchMock, advance } = setup();
    for (let i = 0; i < 5; i++) await reporter.report({ method: "GET", path: "/api/dup", status: 500 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const outcomes: string[] = [];
    for (let i = 0; i < 25; i++) outcomes.push(await reporter.report({ method: "GET", path: `/api/p${i}`, status: 500 }));
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(19); // 1 above + 19 = 20
    expect(outcomes.filter((o) => o === "rate-limited")).toHaveLength(6);

    advance(61_000);
    expect(await reporter.report({ method: "GET", path: "/api/later", status: 500 })).toBe("sent");
  });

  it("allows a retry after a failed delivery", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue(new Response(null, { status: 204 }));
    const { reporter } = setup({ fetch: fetchMock as unknown as typeof fetch });
    const incident = { method: "GET", path: "/api/state", status: 500 };
    expect(await reporter.report(incident)).toBe("failed");
    expect(await reporter.report(incident)).toBe("sent");
  });
});

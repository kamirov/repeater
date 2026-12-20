// @vitest-environment node
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { describe, expect, it, vi } from "vitest";

import { MAX_BODY_BYTES } from "../../shared/errorReport/schema";
import { createErrorReportEndpoint } from "./endpoint";

const WEBHOOK = "https://discord.com/api/webhooks/123456789/abc-DEF_ghi";

function report(overrides: Record<string, unknown> = {}) {
  return {
    diagnosticVersion: 1,
    kind: "browser",
    incidentId: crypto.randomUUID(),
    sessionId: crypto.randomUUID(),
    occurredAt: "2026-03-04T05:06:07.890Z",
    build: "abc1234",
    environment: "prd",
    source: "repeater-ui",
    route: "/",
    previousRoute: null,
    name: "TypeError",
    message: `boom ${Math.random()}`,
    breadcrumbs: [],
    omittedBreadcrumbs: 0,
    ...overrides,
  };
}

function request(body: unknown, { method = "POST", headers = {} as Record<string, string>, ip = "203.0.113.1" } = {}) {
  return {
    method,
    body,
    headers: { "x-forwarded-for": `${ip}, 10.0.0.1`, ...headers },
    query: { route: ["error-report"] },
  } as unknown as VercelRequest;
}

function response() {
  const result = {
    statusCode: 0,
    body: undefined as unknown,
    headers: new Map<string, string>(),
    status: vi.fn((code: number) => { result.statusCode = code; return result; }),
    json: vi.fn((body: unknown) => { result.body = body; return result; }),
    end: vi.fn(() => result),
    setHeader: vi.fn((name: string, value: string) => { result.headers.set(name, value); return result; }),
  };
  return result;
}

function setup(overrides: Parameters<typeof createErrorReportEndpoint>[0] = {}) {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
  const log = vi.fn();
  const handler = createErrorReportEndpoint({
    getWebhookUrl: () => WEBHOOK,
    fetch: fetchMock as unknown as typeof fetch,
    log,
    ...overrides,
  });
  async function send(body: unknown, options?: Parameters<typeof request>[1]) {
    const res = response();
    await handler(request(body, options), res as unknown as VercelResponse);
    return res;
  }
  return { send, fetchMock, log };
}

describe("POST /api/error-report", () => {
  it("accepts a valid report with 202 and forwards it to Discord", async () => {
    const { send, fetchMock } = setup();
    const res = await send(report());
    expect(res.statusCode).toBe(202);
    expect(res.body).toMatchObject({ accepted: true });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe(WEBHOOK);
  });

  it("returns 503 when reporting is not configured and sends nothing", async () => {
    const { send, fetchMock } = setup({ getWebhookUrl: () => null });
    const res = await send(report());
    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ error: { code: "REPORTING_DISABLED" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 405 for other methods", async () => {
    const { send } = setup();
    const res = await send(undefined, { method: "GET" });
    expect(res.statusCode).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });

  it("returns 413 when the declared content length exceeds 256KB", async () => {
    const { send, fetchMock } = setup();
    const res = await send(report(), { headers: { "content-length": String(MAX_BODY_BYTES + 1) } });
    expect(res.statusCode).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 413 when the actual body exceeds 256KB despite a missing or lying content length", async () => {
    const { send, fetchMock } = setup();
    const huge = report({ message: "x".repeat(MAX_BODY_BYTES) });
    expect((await send(huge)).statusCode).toBe(413);
    expect((await send(JSON.stringify(huge), { headers: { "content-length": "10" } })).statusCode).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 400 with validation errors for schema violations", async () => {
    const { send, fetchMock } = setup();
    const res = await send(report({ kind: "api", environment: "staging", extra: true, incidentId: "nope" }));
    expect(res.statusCode).toBe(400);
    const body = res.body as { error: { code: string; issues: { path: string; message: string }[] } };
    expect(body.error.code).toBe("INVALID_REPORT");
    const paths = body.error.issues.map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["kind", "environment", "incidentId"]));
    expect(body.error.issues.every((i) => typeof i.message === "string")).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([[undefined], [null], ["{not json"], ["[]"], [42]])("returns 400 for a malformed body (%s)", async (body) => {
    const { send } = setup();
    expect((await send(body)).statusCode).toBe(400);
  });

  it("accepts a JSON string body", async () => {
    const { send } = setup();
    expect((await send(JSON.stringify(report()))).statusCode).toBe(202);
  });

  it("only accepts browser reports from this app's UI", async () => {
    const { send } = setup();
    expect((await send(report({ source: "repeater-api" }))).statusCode).toBe(400);
    expect((await send(report({ source: "other-ui" }))).statusCode).toBe(400);
  });

  it("re-scrubs every free-text field server-side before forwarding", async () => {
    const { send, fetchMock } = setup();
    const res = await send(
      report({
        message: "failed password=hunter2 for dancer@example.com via https://discord.com/api/webhooks/1/zzz-SECRET",
        stack: "at x (https://app.test/a.js?token=tok9f8e7d:1:2)",
        route: "/page?secretWord=open-sesame#frag",
        previousRoute: "/old?apiKey=k",
        browser: "UA Bearer abc.def.ghi",
        breadcrumbs: [
          { at: "2026-03-04T05:06:06.890Z", action: "request", sequence: 1, method: "POST", url: "https://app.test/api/x?token=1", status: 500, label: "password=1" },
        ],
        request: { url: "/api/x?secret=1", method: "POST", outcome: "network-error" },
      }),
    );
    expect(res.statusCode).toBe(202);
    const form = (fetchMock.mock.calls[0][1] as RequestInit).body as FormData;
    const everything = `${form.get("payload_json")}${await (form.get("files[0]") as File).text()}`;
    expect(everything).not.toMatch(/hunter2|dancer@example|zzz-SECRET|tok9f8e7d|open-sesame|apiKey=k|abc\.def\.ghi|token=1|secret=1|password=1|#frag/);
    const sent = JSON.parse(await (form.get("files[0]") as File).text());
    expect(sent.route).toBe("/page");
    expect(sent.previousRoute).toBe("/old");
  });

  it("suppresses duplicates with 202 without a second Discord post", async () => {
    const { send, fetchMock } = setup();
    const same = report({ message: "same" });
    expect((await send(same)).statusCode).toBe(202);
    const second = await send({ ...same, incidentId: crypto.randomUUID() });
    expect(second.statusCode).toBe(202);
    expect(second.body).toMatchObject({ accepted: true, duplicate: true });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("rate-limits each IP to 10 reports per minute with 429, and duplicates do not consume it", async () => {
    let now = 1_700_000_000_000;
    const { send, fetchMock } = setup({ now: () => now });
    for (let i = 0; i < 20; i++) await send(report({ message: "dup" }));
    expect(fetchMock).toHaveBeenCalledOnce();

    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await send(report())).statusCode);
    expect(statuses.filter((s) => s === 202)).toHaveLength(9); // 1 above + 9 = 10
    expect(statuses.filter((s) => s === 429)).toHaveLength(3);

    // A different IP is unaffected; the first IP recovers after a minute.
    expect((await send(report(), { ip: "198.51.100.7" })).statusCode).toBe(202);
    now += 61_000;
    expect((await send(report())).statusCode).toBe(202);
  });

  it("does not let one IP's rejected reports use up the global allowance of other clients", async () => {
    const { send } = setup();
    for (let i = 0; i < 40; i++) await send(report(), { ip: "203.0.113.9" }); // 10 accepted, 30 rejected
    const others: number[] = [];
    for (let i = 0; i < 20; i++) others.push((await send(report(), { ip: `198.51.100.${i + 1}` })).statusCode);
    expect(others.every((status) => status === 202)).toBe(true);
  });

  it("a rate-limited report can be retried later (it was not recorded as sent)", async () => {
    let now = 1_700_000_000_000;
    const { send } = setup({ now: () => now });
    for (let i = 0; i < 10; i++) await send(report());
    const blocked = report({ message: "blocked one" });
    expect((await send(blocked)).statusCode).toBe(429);
    now += 61_000;
    const retry = await send(blocked);
    expect(retry.statusCode).toBe(202);
    expect(retry.body).not.toMatchObject({ duplicate: true });
  });

  it("returns 502 when Discord rejects the report, logs without leaking the webhook, and allows a retry", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("nope", { status: 500 }))
      .mockResolvedValue(new Response(null, { status: 204 }));
    const { send, log } = setup({ fetch: fetchMock as unknown as typeof fetch });
    const payload = report({ message: "retry me" });
    const failed = await send(payload);
    expect(failed.statusCode).toBe(502);
    expect(failed.body).toMatchObject({ error: { code: "DELIVERY_FAILED" } });
    expect(JSON.stringify(log.mock.calls)).not.toContain("abc-DEF_ghi");
    expect((await send(payload)).statusCode).toBe(202);
  });

  it("returns 502 when the Discord request itself throws", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const { send } = setup({ fetch: fetchMock as unknown as typeof fetch });
    expect((await send(report())).statusCode).toBe(502);
  });

  it("sends no cookies, auth or stored headers to Discord", async () => {
    const { send, fetchMock } = setup();
    await send(report(), { headers: { cookie: "a=b", authorization: "Bearer zzz", "x-repeater-secret": "word" } });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { browserReportSchema, MAX_BODY_BYTES } from "../../../shared/errorReport/schema";
import { createBrowserReporter } from "./browserReporter";

const INCIDENT_TIME = Date.parse("2026-03-04T05:06:07.000Z");

function setup(options: Partial<Parameters<typeof createBrowserReporter>[0]> = {}) {
  let now = INCIDENT_TIME - 60_000;
  const sendMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ accepted: true }), { status: 202 }));
  const appFetch = vi.fn<typeof fetch>(async () =>
    new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
  );
  const reporter = createBrowserReporter({
    now: () => now,
    send: sendMock as unknown as typeof fetch,
    fetch: appFetch as unknown as typeof fetch,
    build: { sha: "abc1234", environment: "preview" },
    ...options,
  });
  return {
    reporter,
    sendMock,
    appFetch,
    setNow: (value: number) => (now = value),
    advance: (ms: number) => (now += ms),
    sent: (call = 0) => JSON.parse((sendMock.mock.calls[call][1] as RequestInit).body as string),
  };
}

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
});

describe("browser reporter", () => {
  it("posts diagnostics to /api/error-report with plain fetch", async () => {
    const { reporter, sendMock, sent, setNow } = setup();
    setNow(INCIDENT_TIME);
    const error = new TypeError("x is not a function");

    await expect(reporter.report(error)).resolves.toBe("sent");

    expect(sendMock).toHaveBeenCalledOnce();
    const [url, init] = sendMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/error-report");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    const body = sent();
    expect(body).toMatchObject({
      diagnosticVersion: 1,
      kind: "browser",
      source: "repeater-ui",
      build: "abc1234",
      environment: "preview",
      name: "TypeError",
      message: "x is not a function",
      route: "/",
      occurredAt: "2026-03-04T05:06:07.000Z",
      timeOnPageMs: 60_000,
    });
    expect(body.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.incidentId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.stack).toContain("TypeError");
    expect(body).toMatchObject({ viewport: { width: expect.any(Number), height: expect.any(Number) }, online: true });
    expect(browserReportSchema.safeParse(body).success).toBe(true);
  });

  it("scrubs secrets from the message, stack and route before sending", async () => {
    window.history.replaceState({}, "", "/library?token=abc#section");
    const { reporter, sent } = setup();
    const error = new Error("Failed password=hunter2 for dancer@example.com");
    error.stack = "Error: x\n    at f (https://app.test/a.js?v=1&secret=2:3:4)";
    await reporter.report(error);
    const body = sent();
    expect(JSON.stringify(body)).not.toMatch(/hunter2|dancer@example|secret=2|token=abc|#section/);
    expect(body.route).toBe("/library");
    window.history.replaceState({}, "", "/");
  });

  it("always produces schema-valid, size-capped reports, even for enormous input", async () => {
    const { reporter, sent } = setup();
    const error = new Error("m".repeat(100_000));
    error.name = "N".repeat(1000);
    error.stack = "s".repeat(500_000);
    for (let i = 0; i < 500; i++) reporter.recordBreadcrumb("tick", { label: "l".repeat(2000) });
    await reporter.report(error);
    const raw = (JSON.stringify(sent()));
    expect(raw.length).toBeLessThan(MAX_BODY_BYTES);
    expect(browserReportSchema.safeParse(sent()).success).toBe(true);
    expect(sent().breadcrumbs).toHaveLength(200);
    expect(sent().omittedBreadcrumbs).toBeGreaterThan(0);
  });

  it("handles non-Error throwables", async () => {
    const { reporter, sent } = setup();
    await reporter.report({ code: 42 });
    expect(sent().message).toBe('{"code":42}');
    expect(browserReportSchema.safeParse(sent()).success).toBe(true);
  });

  it("de-duplicates identical incidents for 60s and then reports again", async () => {
    const { reporter, sendMock, advance } = setup();
    expect(await reporter.report(new Error("same"))).toBe("sent");
    expect(await reporter.report(new Error("same"))).toBe("duplicate");
    advance(61_000);
    expect(await reporter.report(new Error("same"))).toBe("sent");
    expect(sendMock).toHaveBeenCalledTimes(2);
  });

  it("limits distinct incidents to 5 per minute and duplicates do not consume the limit", async () => {
    const { reporter, sendMock, advance } = setup();
    for (let i = 0; i < 10; i++) await reporter.report(new Error("dup"));
    const outcomes: string[] = [];
    for (let i = 0; i < 8; i++) outcomes.push(await reporter.report(new Error(`distinct ${i}`)));
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(4); // 1 earlier + 4 = 5
    expect(outcomes.filter((o) => o === "rate-limited")).toHaveLength(4);
    expect(sendMock).toHaveBeenCalledTimes(5);
    advance(61_000);
    expect(await reporter.report(new Error("after window"))).toBe("sent");
  });

  it("never throws or rejects when sending fails, and returns failed", async () => {
    const { reporter } = setup({ send: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch });
    await expect(reporter.report(new Error("x"))).resolves.toBe("failed");
  });

  it("treats a non-2xx response as failed without throwing", async () => {
    const { reporter } = setup({ send: vi.fn(async () => new Response("{}", { status: 503 })) as unknown as typeof fetch });
    await expect(reporter.report(new Error("x"))).resolves.toBe("failed");
  });

  it("never throws when building the report fails", async () => {
    const { reporter, sendMock } = setup();
    const hostile = { get message(): string { throw new Error("getter exploded"); } };
    await expect(reporter.report(hostile)).resolves.toBeDefined();
    expect(sendMock.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("does not report ignorable errors", async () => {
    const { reporter, sendMock } = setup();
    expect(await reporter.report(new Error("ResizeObserver loop completed with undelivered notifications."))).toBe("ignored");
    const abort = new Error("aborted");
    abort.name = "AbortError";
    expect(await reporter.report(abort)).toBe("ignored");
    const ext = new Error("boom");
    ext.stack = "at chrome-extension://abc/x.js:1:1";
    expect(await reporter.report(ext)).toBe("ignored");
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("includes the last breadcrumbs, the previous route and page state", async () => {
    const { reporter, sent } = setup();
    uninstall = reporter.install();
    window.history.pushState({}, "", "/styles");
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));

    await reporter.report(new Error("with crumbs"));
    const body = sent();
    const actions = body.breadcrumbs.map((b: { action: string; label?: string }) => `${b.action}:${b.label ?? ""}`);
    expect(actions).toEqual(
      expect.arrayContaining(["navigation:/", "navigation:/styles", "connectivity:offline", "connectivity:online", "focus:lost", "focus:gained", "visibility:visible"]),
    );
    expect(actions.some((a: string) => a.startsWith("viewport:"))).toBe(true);
    expect(body.route).toBe("/styles");
    expect(body.previousRoute).toBe("/");
    expect(body.breadcrumbs.map((b: { sequence: number }) => b.sequence)).toEqual([...body.breadcrumbs.map((b: { sequence: number }) => b.sequence)].sort((a, b) => a - b));
    window.history.pushState({}, "", "/");
  });

  describe("global handlers", () => {
    it("reports uncaught errors", async () => {
      const { reporter, sendMock, sent } = setup();
      uninstall = reporter.install();
      window.dispatchEvent(new ErrorEvent("error", { error: new RangeError("kaboom"), message: "kaboom", filename: "https://app.test/a.js" }));
      await vi.waitFor(() => expect(sendMock).toHaveBeenCalledOnce());
      expect(sent()).toMatchObject({ name: "RangeError", message: "kaboom" });
    });

    it("reports uncaught errors that carry only a message", async () => {
      const { reporter, sendMock, sent } = setup();
      uninstall = reporter.install();
      window.dispatchEvent(new ErrorEvent("error", { message: "Script exploded", filename: "https://app.test/a.js" }));
      await vi.waitFor(() => expect(sendMock).toHaveBeenCalledOnce());
      expect(sent().message).toBe("Script exploded");
    });

    it("ignores extension errors, ResizeObserver noise and resource load errors", async () => {
      const { reporter, sendMock } = setup();
      uninstall = reporter.install();
      window.dispatchEvent(new ErrorEvent("error", { message: "boom", filename: "chrome-extension://abc/x.js" }));
      window.dispatchEvent(new ErrorEvent("error", { message: "ResizeObserver loop limit exceeded" }));
      const img = document.createElement("img");
      document.body.append(img);
      img.dispatchEvent(new Event("error"));
      img.remove();
      await new Promise((r) => setTimeout(r, 10));
      expect(sendMock).not.toHaveBeenCalled();
    });

    it("reports unhandled promise rejections", async () => {
      const { reporter, sendMock, sent } = setup();
      uninstall = reporter.install();
      window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("rejected!") }));
      await vi.waitFor(() => expect(sendMock).toHaveBeenCalledOnce());
      expect(sent()).toMatchObject({ message: "rejected!" });
    });

    it("stops listening after uninstall", async () => {
      const { reporter, sendMock } = setup();
      const stop = reporter.install();
      stop();
      // (A rejection event: an unhandled "error" event would be flagged by the test runner itself.)
      window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("late") }));
      window.dispatchEvent(new Event("offline"));
      await new Promise((r) => setTimeout(r, 10));
      expect(reporter.snapshot().breadcrumbs.some((b) => b.label === "offline")).toBe(false);
      expect(sendMock).not.toHaveBeenCalled();
    });
  });

  describe("instrumented fetch", () => {
    it("passes responses through untouched and records a scrubbed request breadcrumb", async () => {
      const { reporter, appFetch, sendMock, sent } = setup();
      const response = await reporter.fetch("/api/state?token=abc", { method: "GET", headers: { "X-Repeater-Secret": "s3cret" }, body: undefined });
      expect(response.status).toBe(200);
      expect(appFetch).toHaveBeenCalledWith("/api/state?token=abc", expect.objectContaining({ method: "GET" }));

      await reporter.report(new Error("later"));
      const crumb = sent().breadcrumbs.find((b: { action: string }) => b.action === "request");
      expect(crumb).toMatchObject({ method: "GET", url: "/api/state", status: 200, outcome: "ok", durationMs: expect.any(Number) });
      expect(JSON.stringify(sent())).not.toMatch(/s3cret|token=abc/);
      expect(sendMock).toHaveBeenCalledOnce();
    });

    it("records HTTP errors as breadcrumbs but does not report them (the server already does)", async () => {
      const failing = vi.fn(async () => new Response("{}", { status: 500 }));
      const { reporter, sendMock, sent } = setup({ fetch: failing as unknown as typeof fetch });
      const response = await reporter.fetch("/api/styles", { method: "POST", body: JSON.stringify({ name: "private body" }) });
      expect(response.status).toBe(500);
      await new Promise((r) => setTimeout(r, 10));
      expect(sendMock).not.toHaveBeenCalled();

      await reporter.report(new Error("later"));
      const crumb = sent().breadcrumbs.find((b: { action: string }) => b.action === "request");
      expect(crumb).toMatchObject({ method: "POST", url: "/api/styles", status: 500, outcome: "http-error" });
      expect(JSON.stringify(sent())).not.toContain("private body");
    });

    it("reports network-level failures and rethrows the original error", async () => {
      const boom = new TypeError("Failed to fetch");
      const failing = vi.fn(async () => { throw boom; });
      const { reporter, sendMock, sent } = setup({ fetch: failing as unknown as typeof fetch });

      await expect(reporter.fetch("/api/state?x=1", { method: "GET" })).rejects.toBe(boom);
      await vi.waitFor(() => expect(sendMock).toHaveBeenCalledOnce());

      expect(sent()).toMatchObject({
        name: "TypeError",
        message: "Failed to fetch",
        request: { url: "/api/state", method: "GET", outcome: "network-error" },
      });
      expect(sent().request.durationMs).toEqual(expect.any(Number));
      expect(browserReportSchema.safeParse(sent()).success).toBe(true);
    });

    it("does not report aborted requests", async () => {
      const abort = Object.assign(new Error("The user aborted a request."), { name: "AbortError" });
      const { reporter, sendMock, sent } = setup({ fetch: (vi.fn(async () => { throw abort; }) as unknown as typeof fetch) });
      await expect(reporter.fetch("/api/state")).rejects.toBe(abort);
      await new Promise((r) => setTimeout(r, 10));
      expect(sendMock).not.toHaveBeenCalled();
      await reporter.report(new Error("later"));
      expect(sent().breadcrumbs.find((b: { action: string }) => b.action === "request")).toMatchObject({ outcome: "aborted" });
    });

    it("does not report request failures while offline", async () => {
      const spy = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
      const failing = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
      const { reporter, sendMock } = setup({ fetch: failing as unknown as typeof fetch });
      await expect(reporter.fetch("/api/state")).rejects.toThrow("Failed to fetch");
      await new Promise((r) => setTimeout(r, 10));
      expect(sendMock).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it("never instruments the error-report endpoint itself", async () => {
      const failing = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
      const { reporter, sendMock } = setup({ fetch: failing as unknown as typeof fetch });
      await expect(reporter.fetch("/api/error-report", { method: "POST" })).rejects.toThrow();
      await new Promise((r) => setTimeout(r, 10));
      expect(sendMock).not.toHaveBeenCalled();
      expect(reporter.snapshot().breadcrumbs.some((b) => b.action === "request")).toBe(false);
    });

    it("accepts URL and Request inputs", async () => {
      const { reporter } = setup();
      await reporter.fetch(new URL("https://app.test/api/state?a=1"));
      await reporter.fetch(new Request("https://app.test/api/styles?b=2", { method: "PUT" }));
      const crumbs = reporter.snapshot().breadcrumbs.filter((b) => b.action === "request");
      expect(crumbs.map((b) => `${b.method} ${b.url}`)).toEqual(["GET https://app.test/api/state", "PUT https://app.test/api/styles"]);
    });
  });
});

describe("environment fallbacks", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));

  it("defaults build info for local runs", async () => {
    const sendMock = vi.fn(async () => new Response("{}", { status: 202 }));
    const reporter = createBrowserReporter({ send: sendMock as unknown as typeof fetch });
    await reporter.report(new Error("x"));
    const body = JSON.parse((sendMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.build).toBe("unknown");
    expect(body.environment).toBe("dev");
  });
});

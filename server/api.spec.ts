// @vitest-environment node
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

import { createApiHandler } from "./api";
import { RepositoryConflictError, type RepeaterRepository } from "./repository";

function repository(): RepeaterRepository {
  return {
    getState: vi.fn().mockResolvedValue({ version: 1, styles: [], activeStyleId: null, delaySeconds: 5 }),
    importState: vi.fn().mockImplementation(async (data) => data),
    createStyle: vi.fn().mockImplementation(async (style) => ({ ...style, moves: [] })),
    updateStyle: vi.fn(), deleteStyle: vi.fn(), createMove: vi.fn(), updateMove: vi.fn(),
    deleteMove: vi.fn(), reorderMoves: vi.fn(), reorderStyles: vi.fn(), updateSettings: vi.fn(),
  };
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

function request(method: string, route: string | string[], body?: unknown, secret?: string): VercelRequest {
  return {
    method,
    query: { route },
    body,
    headers: secret ? { "x-repeater-secret": secret } : {},
  } as unknown as VercelRequest;
}

describe("Repeater API", () => {
  it("validates a secret through the public verification endpoint", async () => {
    const repo = repository();
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const valid = response();
    const invalid = response();

    await handler(request("POST", "auth/secret-word/validate", { secretWord: "correct" }), valid as unknown as VercelResponse);
    await handler(request("POST", ["auth", "secret-word", "validate"], { secretWord: "wrong" }), invalid as unknown as VercelResponse);

    expect(valid.statusCode).toBe(200);
    expect(valid.body).toEqual({ valid: true });
    expect(invalid.body).toEqual({ valid: false });
    expect(repo.getState).not.toHaveBeenCalled();
  });

  it("rejects missing or incorrect secrets before touching the repository", async () => {
    const repo = repository();
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const missing = response();
    const wrong = response();

    await handler(request("GET", ["state"]), missing as unknown as VercelResponse);
    await handler(request("GET", ["state"], undefined, "wrong"), wrong as unknown as VercelResponse);

    expect(missing.statusCode).toBe(401);
    expect(wrong.statusCode).toBe(401);
    expect(missing.body).toMatchObject({ error: { code: "INVALID_SECRET" } });
    expect(repo.getState).not.toHaveBeenCalled();
  });

  it("allows local development requests without a configured secret", async () => {
    const repo = repository();
    const handler = createApiHandler({ repository: repo, allowUnauthenticated: true });
    const res = response();

    await handler(request("GET", ["state"]), res as unknown as VercelResponse);

    expect(res.statusCode).toBe(200);
    expect(repo.getState).toHaveBeenCalledOnce();
  });

  it("requires production authentication configuration unless explicitly bypassed", async () => {
    const repo = repository();
    const handler = createApiHandler({ repository: repo, secret: "" });
    const res = response();

    await handler(request("GET", ["state"]), res as unknown as VercelResponse);

    expect(res.statusCode).toBe(500);
    expect(res.body).toMatchObject({ error: { code: "SERVER_MISCONFIGURED" } });
    expect(repo.getState).not.toHaveBeenCalled();
  });

  it("loads state with no-store caching for an authenticated request", async () => {
    const repo = repository();
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const res = response();

    await handler(request("GET", ["state"], undefined, "correct"), res as unknown as VercelResponse);

    expect(res.statusCode).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(repo.getState).toHaveBeenCalledOnce();
  });

  it("strictly validates create payloads", async () => {
    const repo = repository();
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const res = response();

    await handler(request("POST", ["styles"], { id: "not-a-uuid", name: "Salsa", extra: true }, "correct"), res as unknown as VercelResponse);

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ error: { code: "INVALID_REQUEST" } });
    expect(repo.createStyle).not.toHaveBeenCalled();
  });

  it("dispatches a trimmed style name and description on update", async () => {
    const repo = repository();
    const styleId = "00000000-0000-4000-8000-000000000001";
    vi.mocked(repo.updateStyle).mockResolvedValue({ id: styleId, name: "Salsa", description: "Footwork", moves: [] });
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const withDescription = response();
    const nameOnly = response();

    await handler(request("PATCH", ["styles", styleId], { name: " Salsa ", description: " Footwork " }, "correct"), withDescription as unknown as VercelResponse);
    await handler(request("PATCH", ["styles", styleId], { name: "Salsa" }, "correct"), nameOnly as unknown as VercelResponse);

    expect(withDescription.statusCode).toBe(200);
    expect(repo.updateStyle).toHaveBeenNthCalledWith(1, styleId, { name: "Salsa", description: "Footwork" });
    expect(repo.updateStyle).toHaveBeenNthCalledWith(2, styleId, { name: "Salsa" });
  });

  it("defaults a missing style description when importing legacy data", async () => {
    const repo = repository();
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const res = response();
    const styleId = "00000000-0000-4000-8000-000000000001";

    await handler(request("POST", ["state", "import"], {
      version: 1, styles: [{ id: styleId, name: "Salsa", moves: [] }], activeStyleId: styleId, delaySeconds: 5,
    }, "correct"), res as unknown as VercelResponse);

    expect(res.statusCode).toBe(201);
    expect(repo.importState).toHaveBeenCalledWith(expect.objectContaining({
      styles: [{ id: styleId, name: "Salsa", description: "", moves: [] }],
    }));
  });

  it("maps an empty-only import conflict to 409", async () => {
    const repo = repository();
    vi.mocked(repo.importState).mockRejectedValue(new RepositoryConflictError("exists"));
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const res = response();

    await handler(request("POST", ["state", "import"], {
      version: 1, styles: [], activeStyleId: null, delaySeconds: 5,
    }, "correct"), res as unknown as VercelResponse);

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ error: { code: "BACKEND_NOT_EMPTY" } });
  });

  it("validates and dispatches complete move ordering", async () => {
    const repo = repository();
    vi.mocked(repo.reorderMoves).mockResolvedValue(true);
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const res = response();
    const styleId = "00000000-0000-4000-8000-000000000001";
    const moveId = "00000000-0000-4000-8000-000000000101";

    await handler(request("PUT", ["styles", styleId, "move-order"], { moveIds: [moveId] }, "correct"), res as unknown as VercelResponse);

    expect(res.statusCode).toBe(204);
    expect(repo.reorderMoves).toHaveBeenCalledWith(styleId, [moveId], undefined);
  });

  it("passes the learned move ids through with move ordering", async () => {
    const repo = repository();
    vi.mocked(repo.reorderMoves).mockResolvedValue(true);
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const res = response();
    const styleId = "00000000-0000-4000-8000-000000000001";
    const moveId = "00000000-0000-4000-8000-000000000101";

    await handler(request("PUT", ["styles", styleId, "move-order"], { moveIds: [moveId], learnedMoveIds: [moveId] }, "correct"), res as unknown as VercelResponse);

    expect(res.statusCode).toBe(204);
    expect(repo.reorderMoves).toHaveBeenCalledWith(styleId, [moveId], [moveId]);
  });

  it("validates and dispatches complete style ordering", async () => {
    const repo = repository();
    vi.mocked(repo.reorderStyles).mockResolvedValue(true);
    const handler = createApiHandler({ repository: repo, secret: "correct" });
    const res = response();
    const styleId = "00000000-0000-4000-8000-000000000001";

    await handler(request("PUT", ["styles", "order"], { styleIds: [styleId] }, "correct"), res as unknown as VercelResponse);

    expect(res.statusCode).toBe(204);
    expect(repo.reorderStyles).toHaveBeenCalledWith([styleId]);
  });
});

describe("error reporting", () => {
  const WEBHOOK = "https://discord.com/api/webhooks/123456789/abc-DEF_ghi";

  function reportingSetup(options: { repo?: RepeaterRepository; secret?: string; allowUnauthenticated?: boolean } = {}) {
    const repo = options.repo ?? repository();
    const reportIncident = vi.fn().mockResolvedValue("sent");
    const registered: Promise<unknown>[] = [];
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const handler = createApiHandler({
      repository: repo,
      secret: options.secret ?? "correct",
      allowUnauthenticated: options.allowUnauthenticated,
      reportIncident,
      waitUntil: (promise) => { registered.push(promise); },
      errorReport: { getWebhookUrl: () => WEBHOOK, fetch: fetchMock as unknown as typeof fetch, log: vi.fn() },
    });
    return { repo, handler, reportIncident, registered, fetchMock };
  }

  const browserReport = () => ({
    diagnosticVersion: 1, kind: "browser", incidentId: crypto.randomUUID(), occurredAt: "2026-03-04T05:06:07.890Z",
    build: "abc1234", environment: "prd", source: "repeater-ui", route: "/", name: "Error", message: `m ${Math.random()}`,
    breadcrumbs: [], omittedBreadcrumbs: 0,
  });

  it("reports an error that escapes a handler, after responding 500", async () => {
    const repo = repository();
    const failure = new Error("database exploded");
    vi.mocked(repo.getState).mockRejectedValue(failure);
    const { handler, reportIncident, registered } = reportingSetup({ repo });
    const res = response();

    await handler(request("GET", ["state"], undefined, "correct"), res as unknown as VercelResponse);
    await Promise.all(registered);

    expect(res.statusCode).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("database exploded");
    expect(reportIncident).toHaveBeenCalledOnce();
    expect(reportIncident).toHaveBeenCalledWith(expect.objectContaining({ error: failure, method: "GET", path: "/api/state", status: 500 }));
  });

  it("reports any 5xx response, including ones without an error", async () => {
    const { handler, reportIncident, registered } = reportingSetup({ secret: "" });
    const res = response();

    await handler(request("GET", ["state"]), res as unknown as VercelResponse);
    await Promise.all(registered);

    expect(res.body).toMatchObject({ error: { code: "SERVER_MISCONFIGURED" } });
    expect(reportIncident).toHaveBeenCalledWith(expect.objectContaining({ method: "GET", path: "/api/state", status: 500, error: undefined }));
  });

  it("includes the failing method and nested path", async () => {
    const repo = repository();
    vi.mocked(repo.deleteMove).mockRejectedValue(new Error("nope"));
    const { handler, reportIncident, registered } = reportingSetup({ repo });
    const styleId = "00000000-0000-4000-8000-000000000001";
    const moveId = "00000000-0000-4000-8000-000000000101";

    await handler(request("DELETE", ["styles", styleId, "moves", moveId], undefined, "correct"), response() as unknown as VercelResponse);
    await Promise.all(registered);

    expect(reportIncident).toHaveBeenCalledWith(
      expect.objectContaining({ method: "DELETE", path: `/api/styles/${styleId}/moves/${moveId}` }),
    );
  });

  it.each([
    ["success", () => request("GET", ["state"], undefined, "correct")],
    ["validation failure", () => request("POST", ["styles"], { bad: true }, "correct")],
    ["unauthorized", () => request("GET", ["state"], undefined, "wrong")],
    ["not found", () => request("GET", ["nope"], undefined, "correct")],
  ])("does not report %s responses", async (_name, build) => {
    const { handler, reportIncident, registered } = reportingSetup();
    await handler(build(), response() as unknown as VercelResponse);
    await Promise.all(registered);
    expect(reportIncident).not.toHaveBeenCalled();
  });

  it("does not report a repository conflict (409)", async () => {
    const repo = repository();
    vi.mocked(repo.importState).mockRejectedValue(new RepositoryConflictError("not empty"));
    const { handler, reportIncident, registered } = reportingSetup({ repo });
    const res = response();
    await handler(
      request("POST", ["state", "import"], { version: 1, styles: [], activeStyleId: null, delaySeconds: 5 }, "correct"),
      res as unknown as VercelResponse,
    );
    await Promise.all(registered);
    expect(res.statusCode).toBe(409);
    expect(reportIncident).not.toHaveBeenCalled();
  });

  it("starts reporting only after the response has been flushed", async () => {
    const repo = repository();
    vi.mocked(repo.getState).mockRejectedValue(new Error("late"));
    const { handler, reportIncident, registered } = reportingSetup({ repo });
    const emitter = new EventEmitter();
    const res = Object.assign(response(), {
      once: emitter.once.bind(emitter),
      emit: emitter.emit.bind(emitter),
      writableFinished: false,
    });

    await handler(request("GET", ["state"], undefined, "correct"), res as unknown as VercelResponse);
    expect(res.statusCode).toBe(500);
    expect(registered).toHaveLength(1); // platform told to keep the invocation alive
    expect(reportIncident).not.toHaveBeenCalled();

    res.emit("finish");
    await Promise.all(registered);
    expect(reportIncident).toHaveBeenCalledOnce();
  });

  it("never lets a failing reporter affect the response", async () => {
    const repo = repository();
    vi.mocked(repo.getState).mockRejectedValue(new Error("db"));
    const handler = createApiHandler({
      repository: repo,
      secret: "correct",
      reportIncident: () => { throw new Error("reporter blew up"); },
      waitUntil: vi.fn(),
    });
    const res = response();
    await expect(handler(request("GET", ["state"], undefined, "correct"), res as unknown as VercelResponse)).resolves.not.toThrow();
    expect(res.statusCode).toBe(500);
  });

  describe("POST /api/error-report", () => {
    it("is callable without authentication, even with a wrong or missing secret", async () => {
      const { handler, fetchMock } = reportingSetup();
      const none = response();
      const wrong = response();
      await handler(request("POST", ["error-report"], browserReport()), none as unknown as VercelResponse);
      await handler(request("POST", ["error-report"], browserReport(), "wrong"), wrong as unknown as VercelResponse);
      expect(none.statusCode).toBe(202);
      expect(wrong.statusCode).toBe(202);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("works even when the app's secret is not configured", async () => {
      const { handler } = reportingSetup({ secret: "" });
      const res = response();
      await handler(request("POST", ["error-report"], browserReport()), res as unknown as VercelResponse);
      expect(res.statusCode).toBe(202);
    });

    it("never reports its own failures, so it cannot recurse", async () => {
      const repo = repository();
      const reportIncident = vi.fn();
      const registered: Promise<unknown>[] = [];
      const fetchMock = vi.fn(async () => new Response("down", { status: 500 }));
      const handler = createApiHandler({
        repository: repo, secret: "correct", reportIncident, waitUntil: (p) => { registered.push(p); },
        errorReport: { getWebhookUrl: () => WEBHOOK, fetch: fetchMock as unknown as typeof fetch, log: vi.fn() },
      });
      const failed = response();
      await handler(request("POST", ["error-report"], browserReport()), failed as unknown as VercelResponse);
      expect(failed.statusCode).toBe(502);

      const disabledHandler = createApiHandler({
        repository: repo, secret: "correct", reportIncident, waitUntil: (p) => { registered.push(p); },
        errorReport: { getWebhookUrl: () => null, log: vi.fn() },
      });
      const disabled = response();
      await disabledHandler(request("POST", ["error-report"], browserReport()), disabled as unknown as VercelResponse);
      expect(disabled.statusCode).toBe(503);

      await Promise.all(registered);
      expect(reportIncident).not.toHaveBeenCalled();
      expect(repo.getState).not.toHaveBeenCalled();
    });

    it("uses its own responses, not the app's error format", async () => {
      const { handler } = reportingSetup();
      const res = response();
      await handler(request("POST", ["error-report"], { nope: true }), res as unknown as VercelResponse);
      expect(res.statusCode).toBe(400);
      expect(res.body).toMatchObject({ error: { code: "INVALID_REPORT" } });
      expect(res.body).not.toMatchObject({ error: { code: "INVALID_REQUEST" } });
    });
  });

  // Deliberate policy: every route requires the secret, except these two.
  describe("authentication policy", () => {
    const publicRoutes = new Set(["POST auth/secret-word/validate", "POST error-report"]);
    const id = "00000000-0000-4000-8000-000000000001";
    const routes: [string, string[]][] = [
      ["GET", ["state"]],
      ["POST", ["state", "import"]],
      ["POST", ["styles"]],
      ["PATCH", ["styles", id]],
      ["DELETE", ["styles", id]],
      ["PUT", ["styles", "order"]],
      ["PUT", ["styles", id, "move-order"]],
      ["POST", ["styles", id, "moves"]],
      ["PATCH", ["styles", id, "moves", id]],
      ["DELETE", ["styles", id, "moves", id]],
      ["PATCH", ["settings"]],
      ["POST", ["auth", "secret-word", "validate"]],
      ["POST", ["error-report"]],
    ];

    it.each(routes)("%s /%s", async (method, route) => {
      const repo = repository();
      const { handler } = reportingSetup({ repo });
      const res = response();
      await handler(request(method, route, method === "GET" ? undefined : {}), res as unknown as VercelResponse);
      const isPublic = publicRoutes.has(`${method} ${route.join("/")}`);
      if (isPublic) expect(res.statusCode).not.toBe(401);
      else expect(res.statusCode).toBe(401);
      if (!isPublic) expect(Object.values(repo).every((fn) => !vi.isMockFunction(fn) || fn.mock.calls.length === 0)).toBe(true);
    });
  });
});

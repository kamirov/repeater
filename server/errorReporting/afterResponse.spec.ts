// @vitest-environment node
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runAfterResponse, vercelWaitUntil } from "./afterResponse";

describe("runAfterResponse", () => {
  it("waits for the response to finish before running the task", async () => {
    const response = Object.assign(new EventEmitter(), { writableFinished: false });
    const task = vi.fn(async () => undefined);
    const register = vi.fn();

    runAfterResponse(response as never, task, register);

    expect(register).toHaveBeenCalledOnce(); // registered immediately so the platform keeps the invocation alive
    expect(task).not.toHaveBeenCalled();
    response.emit("finish");
    expect(task).toHaveBeenCalledOnce();
    response.emit("close");
    expect(task).toHaveBeenCalledOnce();
    await expect(register.mock.calls[0][0]).resolves.toBeUndefined();
  });

  it("still runs if the connection closes without finishing", () => {
    const response = Object.assign(new EventEmitter(), { writableFinished: false });
    const task = vi.fn(async () => undefined);
    runAfterResponse(response as never, task, vi.fn());
    response.emit("close");
    expect(task).toHaveBeenCalledOnce();
  });

  it("runs immediately when the response is already finished or has no events", () => {
    const task = vi.fn(async () => undefined);
    runAfterResponse({ writableFinished: true } as never, task, vi.fn());
    runAfterResponse({} as never, task, vi.fn());
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("swallows task and registration failures", async () => {
    const register = vi.fn(() => { throw new Error("no context"); });
    expect(() => runAfterResponse({} as never, async () => { throw new Error("boom"); }, register)).not.toThrow();
    expect(() => runAfterResponse({} as never, () => { throw new Error("sync boom"); }, vi.fn())).not.toThrow();
    await Promise.resolve();
  });
});

describe("vercelWaitUntil", () => {
  const symbol = Symbol.for("@vercel/request-context");
  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[symbol];
  });

  it("hands the promise to Vercel's request context when present", () => {
    const waitUntil = vi.fn();
    (globalThis as Record<symbol, unknown>)[symbol] = { get: () => ({ waitUntil }) };
    const promise = Promise.resolve();
    vercelWaitUntil(promise);
    expect(waitUntil).toHaveBeenCalledWith(promise);
  });

  it("is a no-op outside Vercel", () => {
    expect(() => vercelWaitUntil(Promise.resolve())).not.toThrow();
  });
});

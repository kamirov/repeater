import { describe, expect, it } from "vitest";

import { shouldIgnoreError } from "./ignore";

const err = (message: string, extra: Partial<{ name: string; stack: string }> = {}) => ({ name: "Error", message, ...extra });

describe("shouldIgnoreError", () => {
  it.each([
    "ResizeObserver loop limit exceeded",
    "ResizeObserver loop completed with undelivered notifications.",
  ])("ignores ResizeObserver noise: %s", (message) => {
    expect(shouldIgnoreError(err(message))).toBe(true);
  });

  it.each([
    ["stack", { stack: "Error: x\n    at https://x/y.js\n    at chrome-extension://abcdef/content.js:1:1" }],
    ["stack (moz)", { stack: "at moz-extension://1234/inject.js:2:2" }],
    ["stack (safari)", { stack: "at safari-web-extension://9/x.js:2:2" }],
  ])("ignores browser-extension errors (%s)", (_n, extra) => {
    expect(shouldIgnoreError(err("boom", extra))).toBe(true);
  });

  it("ignores errors whose source file is an extension", () => {
    expect(shouldIgnoreError(err("boom"), { filename: "chrome-extension://abc/x.js" })).toBe(true);
    expect(shouldIgnoreError(err("boom"), { filename: "https://app.test/assets/index.js" })).toBe(false);
  });

  it("ignores aborted requests", () => {
    expect(shouldIgnoreError({ name: "AbortError", message: "The user aborted a request." })).toBe(true);
    expect(shouldIgnoreError(err("signal is aborted without reason"), { isRequest: true })).toBe(true);
    expect(shouldIgnoreError(err("Request cancelled"), { isRequest: true })).toBe(true);
  });

  it("ignores request failures while offline, but not other errors", () => {
    expect(shouldIgnoreError(err("Failed to fetch", { name: "TypeError" }), { isRequest: true, offline: true })).toBe(true);
    expect(shouldIgnoreError(err("Cannot read properties of undefined"), { offline: true })).toBe(false);
  });

  it("does not ignore real errors", () => {
    expect(shouldIgnoreError(err("Cannot read properties of undefined", { stack: "at https://app.test/a.js:1:1" }))).toBe(false);
    expect(shouldIgnoreError(err("Transaction aborted by user"))).toBe(false);
    expect(shouldIgnoreError(err("Failed to fetch", { name: "TypeError" }), { isRequest: true })).toBe(false);
  });
});

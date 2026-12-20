import { describe, expect, it } from "vitest";

import { clip, REDACTED, sanitizeValue, scrubString, scrubUrl } from "./scrub";

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.c2lnbmF0dXJlLXZhbHVl";

describe("scrubString", () => {
  it("redacts JWTs and bearer tokens", () => {
    const out = scrubString(`failed with ${JWT} and Bearer abc.def-123_456=`);
    expect(out).not.toContain(JWT);
    expect(out).not.toContain("abc.def-123_456");
    expect(out).toContain("[jwt]");
    expect(out).toContain("Bearer [redacted]");
  });

  it.each([
    ["password=hunter2", "hunter2"],
    ['{"token":"abc123"}', "abc123"],
    ["secret: s3cr3t-value", "s3cr3t-value"],
    ["api_key=AKIA123456", "AKIA123456"],
    ["x-repeater-secret: my-word", "my-word"],
    ["secretWord=open-sesame", "open-sesame"],
    ["Authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"],
    ["apiKey = 'quoted value'", "quoted value"],
  ])("redacts key/value pair %s", (input, leaked) => {
    const out = scrubString(input);
    expect(out).not.toContain(leaked);
    expect(out).toContain(REDACTED);
  });

  it("redacts emails", () => {
    expect(scrubString("sent to dancer@example.com today")).toBe("sent to [email] today");
  });

  it("redacts Discord webhook URLs, including ptb and v-prefixed forms", () => {
    const urls = [
      "https://discord.com/api/webhooks/123456/abc_DEF-ghi",
      "https://discordapp.com/api/v10/webhooks/123456/abc_DEF-ghi?wait=true",
      "https://ptb.discord.com/api/webhooks/123456/abc_DEF-ghi",
    ];
    for (const url of urls) {
      const out = scrubString(`posting to ${url} failed`);
      expect(out).toBe("posting to [discord-webhook] failed");
    }
  });

  it("redacts credentials embedded in connection strings", () => {
    const out = scrubString("connect postgresql://user:p4ss@ep-host.neon.tech/db?sslmode=require failed");
    expect(out).not.toContain("p4ss");
    expect(out).not.toContain("user");
  });

  it("strips query strings and hashes from embedded URLs but keeps line/column suffixes", () => {
    const out = scrubString(
      "at https://app.example.com/assets/index.js?v=abc&token=zzz:10:20 and see https://x.test/a/b?q=1#frag.",
    );
    expect(out).toContain("https://app.example.com/assets/index.js:10:20");
    expect(out).toContain("https://x.test/a/b");
    expect(out).not.toMatch(/[?#]/);
  });

  it("leaves ordinary text alone", () => {
    expect(scrubString("Cannot read properties of undefined (reading 'id')")).toBe(
      "Cannot read properties of undefined (reading 'id')",
    );
  });

  it("is safe on very long and non-string input", () => {
    expect(scrubString("a".repeat(100_000)).length).toBe(100_000);
    expect(scrubString(undefined as unknown as string)).toBe("");
  });
});

describe("scrubUrl", () => {
  it("strips query, hash and credentials from absolute URLs", () => {
    expect(scrubUrl("https://user:pw@app.test/api/state?secret=1#x")).toBe("https://app.test/api/state");
  });

  it("keeps only the path of relative URLs", () => {
    expect(scrubUrl("/api/styles/abc?token=1#h")).toBe("/api/styles/abc");
  });

  it("falls back to cutting at ? or # for unparseable values", () => {
    expect(scrubUrl("http://[bad?x=1")).toBe("http://[bad");
  });
});

describe("sanitizeValue", () => {
  it("redacts sensitive keys at any depth and scrubs nested strings", () => {
    const out = sanitizeValue({
      message: "user a@b.co failed",
      nested: { password: "x", Authorization: "Bearer abc", list: [{ apiKey: "k" }, "token=1"] },
      url: "/api/x?token=1",
      count: 3,
    }) as Record<string, unknown>;
    expect(out).toEqual({
      message: "user [email] failed",
      nested: { password: REDACTED, Authorization: REDACTED, list: [{ apiKey: REDACTED }, `token=${REDACTED}`] },
      url: "/api/x",
      count: 3,
    });
  });

  it("limits recursion depth instead of overflowing", () => {
    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let i = 0; i < 50; i++) {
      cursor.next = {};
      cursor = cursor.next as Record<string, unknown>;
    }
    expect(() => sanitizeValue(deep)).not.toThrow();
  });
});

describe("clip", () => {
  it("returns short strings unchanged and clips long ones with an ellipsis", () => {
    expect(clip("abc", 5)).toBe("abc");
    expect(clip("abcdefgh", 5)).toBe("abcd…");
    expect(clip("abcdefgh", 5).length).toBe(5);
  });

  it("does not split surrogate pairs", () => {
    const out = clip("ab😀cd", 4);
    expect(out.length).toBeLessThanOrEqual(4);
    expect(out).not.toMatch(/[\uD800-\uDBFF]…$/);
  });
});

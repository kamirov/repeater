import { describe, expect, it } from "vitest";

import { resolveEnvironment, shortSha } from "./buildInfo";

describe("build info", () => {
  it("maps Vercel environments to report environments", () => {
    expect(resolveEnvironment("production")).toBe("prd");
    expect(resolveEnvironment("preview")).toBe("preview");
    expect(resolveEnvironment("development")).toBe("dev");
    expect(resolveEnvironment(undefined)).toBe("dev");
  });

  it("shortens git SHAs and rejects junk", () => {
    expect(shortSha("0123456789abcdef0123456789abcdef01234567")).toBe("0123456");
    expect(shortSha("ABCDEF1")).toBe("abcdef1");
    expect(shortSha("not-a-sha")).toBe("unknown");
    expect(shortSha(undefined)).toBe("unknown");
  });
});

import { describe, expect, it } from "vitest";

import { createBreadcrumbBuffer } from "./breadcrumbs";

describe("breadcrumb ring buffer", () => {
  it("records timestamped, sequenced breadcrumbs with detail", () => {
    let now = Date.parse("2026-01-01T00:00:00.000Z");
    const buffer = createBreadcrumbBuffer({ now: () => now });
    buffer.add("navigation", { label: "/a" });
    now += 1500;
    buffer.add("request", { method: "GET", url: "/api/x", status: 200 });

    const { breadcrumbs, omitted } = buffer.snapshot();
    expect(omitted).toBe(0);
    expect(breadcrumbs).toEqual([
      { at: "2026-01-01T00:00:00.000Z", action: "navigation", sequence: 0, label: "/a" },
      { at: "2026-01-01T00:00:01.500Z", action: "request", sequence: 1, method: "GET", url: "/api/x", status: 200 },
    ]);
  });

  it("keeps only the newest 200 and counts what it dropped", () => {
    const buffer = createBreadcrumbBuffer();
    for (let i = 0; i < 250; i++) buffer.add("tick", { label: String(i) });
    const { breadcrumbs, omitted } = buffer.snapshot();
    expect(breadcrumbs).toHaveLength(200);
    expect(omitted).toBe(50);
    expect(breadcrumbs[0]).toMatchObject({ sequence: 50, label: "50" });
    expect(breadcrumbs[199]).toMatchObject({ sequence: 249, label: "249" });
  });

  it("honours a custom capacity", () => {
    const buffer = createBreadcrumbBuffer({ max: 3 });
    for (let i = 0; i < 5; i++) buffer.add("t");
    expect(buffer.snapshot().breadcrumbs.map((b) => b.sequence)).toEqual([2, 3, 4]);
    expect(buffer.snapshot().omitted).toBe(2);
  });

  it("scrubs URLs and text, redacts sensitive keys, and clips long values", () => {
    const buffer = createBreadcrumbBuffer();
    buffer.add("request", {
      method: "POST",
      url: "https://app.test/api/x?token=abc#h",
      label: `password=hunter2 ${"x".repeat(1000)}`,
    });
    const [crumb] = buffer.snapshot().breadcrumbs;
    expect(crumb.url).toBe("https://app.test/api/x");
    expect(crumb.label).not.toContain("hunter2");
    expect(crumb.label!.length).toBeLessThanOrEqual(200);
  });

  it("returns snapshots that later writes do not mutate", () => {
    const buffer = createBreadcrumbBuffer();
    buffer.add("a");
    const first = buffer.snapshot();
    buffer.add("b");
    expect(first.breadcrumbs).toHaveLength(1);
  });

  it("never throws on bad input", () => {
    const buffer = createBreadcrumbBuffer();
    expect(() => buffer.add("x", { url: undefined, label: null as unknown as string })).not.toThrow();
  });
});

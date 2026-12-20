import { describe, expect, it } from "vitest";

import { createFloodControl, createRateLimiter, incidentKey } from "./flood";

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe("createRateLimiter", () => {
  it("allows up to max hits per window per key, then recovers", () => {
    const time = clock();
    const limiter = createRateLimiter({ max: 3, windowMs: 60_000, now: time.now });
    expect([1, 2, 3, 4].map(() => limiter.take("a"))).toEqual([true, true, true, false]);
    expect(limiter.take("b")).toBe(true);
    time.advance(60_001);
    expect(limiter.take("a")).toBe(true);
  });

  it("forgets idle keys so memory stays bounded", () => {
    const time = clock();
    const limiter = createRateLimiter({ max: 1, windowMs: 1000, now: time.now, maxKeys: 5 });
    for (let i = 0; i < 20; i++) limiter.take(`k${i}`);
    expect(limiter.size()).toBeLessThanOrEqual(5);
  });
});

describe("createFloodControl", () => {
  it("de-duplicates identical incidents for 60 seconds", () => {
    const time = clock();
    const flood = createFloodControl({ maxPerMinute: 5, now: time.now });
    expect(flood.check("k")).toBe("send");
    expect(flood.check("k")).toBe("duplicate");
    time.advance(59_000);
    expect(flood.check("k")).toBe("duplicate");
    time.advance(1_001);
    expect(flood.check("k")).toBe("send");
  });

  it("rate-limits distinct incidents", () => {
    const time = clock();
    const flood = createFloodControl({ maxPerMinute: 5, now: time.now });
    const results = Array.from({ length: 7 }, (_, i) => flood.check(`k${i}`));
    expect(results).toEqual(["send", "send", "send", "send", "send", "rate-limited", "rate-limited"]);
    time.advance(60_001);
    expect(flood.check("k-new")).toBe("send");
  });

  it("does not let duplicates consume the rate limit", () => {
    const time = clock();
    const flood = createFloodControl({ maxPerMinute: 2, now: time.now });
    expect(flood.check("a")).toBe("send");
    for (let i = 0; i < 50; i++) expect(flood.check("a")).toBe("duplicate");
    expect(flood.check("b")).toBe("send");
    expect(flood.check("c")).toBe("rate-limited");
  });

  it("does not remember rate-limited incidents as sent", () => {
    const time = clock();
    const flood = createFloodControl({ maxPerMinute: 1, now: time.now });
    flood.check("a");
    expect(flood.check("b")).toBe("rate-limited");
    time.advance(60_001);
    expect(flood.check("b")).toBe("send");
  });

  it("forget() lets a failed delivery be retried", () => {
    const flood = createFloodControl({ maxPerMinute: 5 });
    expect(flood.check("a")).toBe("send");
    flood.forget("a");
    expect(flood.check("a")).toBe("send");
  });
});

describe("createFloodControl cancel()", () => {
  it("refunds the rate-limit slot and the dedupe entry of a report that was never attempted", () => {
    const flood = createFloodControl({ maxPerMinute: 2 });
    expect(flood.check("a")).toBe("send");
    flood.cancel("a");
    expect(flood.check("b")).toBe("send");
    expect(flood.check("a")).toBe("send"); // not a duplicate: the cancelled attempt is forgotten
    expect(flood.check("c")).toBe("rate-limited"); // only b and a hold slots
  });

  it("only refunds once per reservation", () => {
    const flood = createFloodControl({ maxPerMinute: 1 });
    flood.check("a");
    flood.cancel("a");
    flood.cancel("a");
    expect(flood.check("b")).toBe("send");
    expect(flood.check("c")).toBe("rate-limited");
  });
});

describe("incidentKey", () => {
  it("joins kind, name, message and route", () => {
    expect(incidentKey({ kind: "browser", name: "TypeError", message: "x", route: "/" })).toBe("browser|TypeError|x|/");
    expect(incidentKey({ kind: "api", name: "E", message: "m" })).toBe("api|E|m|");
  });
});

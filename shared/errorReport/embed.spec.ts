import { describe, expect, it } from "vitest";

import {
  buildDiscordMessage,
  diagnosticsFilename,
  EMBED_COLOR,
  embedLength,
  MAX_EMBED_LENGTH,
  MAX_FIELD_VALUE,
} from "./embed";
import type { Diagnostics } from "./schema";

const occurredAt = "2026-03-04T05:06:07.890Z";

function diagnostics(overrides: Partial<Diagnostics> = {}): Diagnostics {
  return {
    diagnosticVersion: 1,
    kind: "browser",
    incidentId: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
    occurredAt,
    build: "abc1234",
    environment: "prd",
    source: "repeater-ui",
    route: "/",
    previousRoute: null,
    name: "TypeError",
    message: "x is not a function",
    stack: "TypeError: x is not a function\n    at a (https://x/a.js:1:1)",
    breadcrumbs: [],
    omittedBreadcrumbs: 0,
    ...overrides,
  };
}

function parse(d: Diagnostics) {
  const message = buildDiscordMessage(d);
  return { message, payload: JSON.parse(message.payloadJson) };
}

describe("diagnosticsFilename", () => {
  it("uses the UTC incident time without colons or milliseconds", () => {
    expect(diagnosticsFilename(occurredAt)).toBe("diagnostics-2026-03-04T05-06-07Z.json");
    expect(diagnosticsFilename("2026-03-04T23:59:59+02:00")).toBe("diagnostics-2026-03-04T21-59-59Z.json");
  });
});

describe("buildDiscordMessage", () => {
  it("builds one red embed titled Error report timestamped with the incident time", () => {
    const { payload } = parse(diagnostics());
    expect(payload.embeds).toHaveLength(1);
    const [embed] = payload.embeds;
    expect(embed.title).toBe("Error report");
    expect(embed.color).toBe(EMBED_COLOR);
    expect(embed.color).toBe(0xed4245);
    expect(embed.timestamp).toBe(occurredAt);
  });

  it("never allows mentions", () => {
    const { payload } = parse(diagnostics({ message: "@everyone <@123> look" }));
    expect(payload.allowed_mentions).toEqual({ parse: [] });
  });

  it("emits fields in the contract order with inline flags", () => {
    const d = diagnostics({
      request: { url: "/api/styles", method: "POST", outcome: "network-error", status: 500, durationMs: 12 },
      breadcrumbs: [{ at: "2026-03-04T05:06:06.890Z", action: "visibility", sequence: 1, label: "hidden" }],
    });
    const { message, payload } = parse(d);
    const fields = payload.embeds[0].fields as { name: string; value: string; inline?: boolean }[];
    expect(fields.map((f) => f.name)).toEqual([
      "Incident", "Source", "Kind", "Environment", "Build", "Route", "Error", "Request", "Recent actions", "Diagnostics",
    ]);
    const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
    expect(byName.Incident.value).toBe(d.incidentId);
    expect(byName.Source).toMatchObject({ value: "repeater-ui", inline: true });
    expect(byName.Kind).toMatchObject({ value: "browser", inline: true });
    expect(byName.Environment).toMatchObject({ value: "prd", inline: true });
    expect(byName.Build.value).toBe("abc1234");
    expect(byName.Route.value).toBe("/");
    expect(byName.Error.value).toBe("TypeError: x is not a function");
    expect(byName.Request.value).toBe("POST /api/styles -> 500");
    expect(byName["Recent actions"].value).toBe("-1.0s · visibility hidden");
    expect(byName.Diagnostics.value).toBe(`Full diagnostics attached as ${message.filename} (formatted JSON).`);
  });

  it("shows only the last 6 breadcrumbs and formats requests with status or outcome", () => {
    const breadcrumbs = Array.from({ length: 10 }, (_, i) => ({
      at: new Date(Date.parse(occurredAt) - (10 - i) * 1000).toISOString(),
      action: i === 9 ? "request" : "navigation",
      sequence: i,
      ...(i === 9 ? { method: "POST", url: "/api/x", status: 500, outcome: "http-error", durationMs: 40 } : { label: `/p${i}` }),
    }));
    const { payload } = parse(diagnostics({ breadcrumbs }));
    const recent = payload.embeds[0].fields.find((f: { name: string }) => f.name === "Recent actions").value as string;
    const lines = recent.split("\n");
    expect(lines).toHaveLength(6);
    expect(lines[0]).toBe("-6.0s · navigation /p4");
    expect(lines[5]).toBe("-1.0s · POST /api/x -> 500");
  });

  it("omits Recent actions for non-browser reports and fields with no value", () => {
    const { payload } = parse(
      diagnostics({
        kind: "api",
        source: "repeater-api",
        sessionId: undefined,
        stack: undefined,
        route: undefined as unknown as string,
        breadcrumbs: [{ at: occurredAt, action: "navigation", sequence: 0 }],
      }),
    );
    const names = payload.embeds[0].fields.map((f: { name: string }) => f.name);
    expect(names).not.toContain("Recent actions");
    expect(names).not.toContain("Route");
  });

  it("clips every field value to 1024 characters", () => {
    const { payload } = parse(diagnostics({ message: "m".repeat(5000), route: "/" + "r".repeat(5000) }));
    for (const f of payload.embeds[0].fields) expect(f.value.length).toBeLessThanOrEqual(MAX_FIELD_VALUE);
    expect(MAX_FIELD_VALUE).toBe(1024);
  });

  it("keeps the whole embed under Discord's 6000 character limit", () => {
    const breadcrumbs = Array.from({ length: 200 }, (_, i) => ({
      at: occurredAt, action: "request", sequence: i, method: "POST", url: "/" + "u".repeat(290), status: 500,
    }));
    const d = diagnostics({
      message: "m".repeat(2000),
      route: "/" + "r".repeat(299),
      request: { url: "/" + "q".repeat(299), method: "DELETE", outcome: "x".repeat(40), status: 500 },
      build: "b".repeat(40),
      breadcrumbs,
    });
    const embed = parse(d).payload.embeds[0];
    expect(embedLength(embed)).toBeLessThanOrEqual(MAX_EMBED_LENGTH);
    expect(MAX_EMBED_LENGTH).toBe(6000);
  });

  it("shrinks fields to fit when many long values would exceed the total", () => {
    const d = diagnostics({
      message: "m".repeat(2000),
      route: "/" + "r".repeat(299),
      build: "b".repeat(40),
      request: { url: "/" + "q".repeat(299), method: "DELETE", outcome: "x".repeat(40), status: 500 },
    });
    const embed = parse(d).payload.embeds[0];
    expect(embedLength(embed)).toBeLessThanOrEqual(MAX_EMBED_LENGTH);
  });

  it("attaches pretty-printed full diagnostics JSON", () => {
    const d = diagnostics();
    const { message } = parse(d);
    expect(message.filename).toBe("diagnostics-2026-03-04T05-06-07Z.json");
    expect(message.diagnosticsJson).toBe(JSON.stringify(d, null, 2));
    expect(message.diagnosticsJson).toContain("\n  \"diagnosticVersion\": 1");
  });
});

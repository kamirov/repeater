// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { buildDiscordMessage } from "../../shared/errorReport/embed";
import type { Diagnostics } from "../../shared/errorReport/schema";
import { createWebhookResolver, parseDiscordWebhookUrl } from "./config";
import { deliverToDiscord, DiscordDeliveryError } from "./discord";

const WEBHOOK = "https://discord.com/api/webhooks/123456789/abc-DEF_ghi";

const diagnostics: Diagnostics = {
  diagnosticVersion: 1,
  kind: "api",
  incidentId: "11111111-1111-4111-8111-111111111111",
  occurredAt: "2026-03-04T05:06:07.890Z",
  build: "abc1234",
  environment: "prd",
  source: "repeater-api",
  route: "/api/state",
  name: "Error",
  message: "boom",
  breadcrumbs: [],
  omittedBreadcrumbs: 0,
};

describe("parseDiscordWebhookUrl", () => {
  it.each([
    WEBHOOK,
    "https://discordapp.com/api/webhooks/1/x",
    "https://discord.com/api/v10/webhooks/1/x",
    "https://canary.discord.com/api/webhooks/1/x",
  ])("accepts %s", (url) => {
    expect(parseDiscordWebhookUrl(url)).toBe(url);
  });

  it.each([
    undefined,
    "",
    "   ",
    "not a url",
    "http://discord.com/api/webhooks/1/x",
    "https://discord.com.evil.test/api/webhooks/1/x",
    "https://evil.test/discord.com/api/webhooks/1/x",
    "https://evil.test/?u=https://discord.com/api/webhooks/1/x",
    "https://user:pw@discord.com/api/webhooks/1/x",
    "https://discord.com/api/channels/1",
    "https://discord.com/webhooks/1/x",
    "https://notdiscord.com/api/webhooks/1/x",
  ])("rejects %s", (url) => {
    expect(parseDiscordWebhookUrl(url)).toBeNull();
  });

  it("trims surrounding whitespace", () => {
    expect(parseDiscordWebhookUrl(`  ${WEBHOOK}\n`)).toBe(WEBHOOK);
  });
});

describe("createWebhookResolver", () => {
  it("returns null with a single warning when unset, and never throws", () => {
    const warn = vi.fn();
    const resolve = createWebhookResolver({ env: () => ({}), warn });
    expect(resolve()).toBeNull();
    expect(resolve()).toBeNull();
    expect(resolve()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("ERROR_REPORT_DISCORD_WEBHOOK_URL");
  });

  it("disables reporting for an invalid URL without echoing it", () => {
    const warn = vi.fn();
    const resolve = createWebhookResolver({ env: () => ({ ERROR_REPORT_DISCORD_WEBHOOK_URL: "https://evil.test/secret-token" }), warn });
    expect(resolve()).toBeNull();
    expect(resolve()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).not.toContain("secret-token");
  });

  it("returns a valid URL silently and re-reads the environment on every call", () => {
    const warn = vi.fn();
    let value: string | undefined = WEBHOOK;
    const resolve = createWebhookResolver({ env: () => ({ ERROR_REPORT_DISCORD_WEBHOOK_URL: value }), warn });
    expect(resolve()).toBe(WEBHOOK);
    value = undefined;
    expect(resolve()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("deliverToDiscord", () => {
  it("posts multipart/form-data with payload_json and the diagnostics file", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const message = buildDiscordMessage(diagnostics);

    await deliverToDiscord(WEBHOOK, message, { fetch: fetchMock as unknown as typeof fetch });

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(WEBHOOK);
    expect(init.method).toBe("POST");
    // fetch must derive the multipart boundary itself, so no manual Content-Type.
    expect(init.headers).toBeUndefined();
    const form = init.body as FormData;
    expect(form).toBeInstanceOf(FormData);

    const payload = JSON.parse(form.get("payload_json") as string);
    expect(payload.embeds[0].title).toBe("Error report");

    const file = form.get("files[0]") as File;
    expect(file.name).toBe("diagnostics-2026-03-04T05-06-07Z.json");
    expect(file.type).toBe("application/json");
    expect(await file.text()).toBe(JSON.stringify(diagnostics, null, 2));
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws a DiscordDeliveryError carrying the status on non-2xx, without leaking the webhook URL", async () => {
    const fetchMock = vi.fn(async () => new Response("rate limited", { status: 429 }));
    const promise = deliverToDiscord(WEBHOOK, buildDiscordMessage(diagnostics), { fetch: fetchMock as unknown as typeof fetch });
    await expect(promise).rejects.toBeInstanceOf(DiscordDeliveryError);
    await expect(promise).rejects.toMatchObject({ status: 429 });
    await expect(promise).rejects.not.toThrow(/abc-DEF_ghi/);
  });

  it("propagates network failures", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(
      deliverToDiscord(WEBHOOK, buildDiscordMessage(diagnostics), { fetch: fetchMock as unknown as typeof fetch }),
    ).rejects.toThrow("fetch failed");
  });
});

describe("deliverToDiscord over a real HTTP connection", () => {
  it("sends a well-formed multipart body that a server can parse", async () => {
    const { createServer } = await import("node:http");
    const received = await new Promise<{ contentType: string; body: string }>((resolve, reject) => {
      const server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          res.statusCode = 204;
          res.end();
          server.close();
          resolve({ contentType: String(req.headers["content-type"]), body: Buffer.concat(chunks).toString("utf8") });
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as { port: number };
        deliverToDiscord(`http://127.0.0.1:${port}/api/webhooks/1/x`, buildDiscordMessage(diagnostics)).catch(reject);
      });
    });

    expect(received.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(received.body).toContain('name="payload_json"');
    expect(received.body).toContain('name="files[0]"; filename="diagnostics-2026-03-04T05-06-07Z.json"');
    expect(received.body).toContain("Content-Type: application/json");
    expect(received.body).toContain('"title":"Error report"');
    expect(received.body).toContain('"diagnosticVersion": 1');
  });
});

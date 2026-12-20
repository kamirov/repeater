import type { DiscordMessage } from "../../shared/errorReport/embed.js";

export class DiscordDeliveryError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "DiscordDeliveryError";
  }
}

const DEFAULT_TIMEOUT_MS = 8000;

/**
 * Posts one report as multipart/form-data: `payload_json` (the embed) plus
 * `files[0]` (the full diagnostics JSON). Throws on any failure; callers decide
 * what to do with it. Error messages never include the webhook URL.
 */
export async function deliverToDiscord(
  webhookUrl: string,
  message: DiscordMessage,
  { fetch: fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }: { fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<void> {
  const form = new FormData();
  form.append("payload_json", message.payloadJson);
  form.append("files[0]", new Blob([message.diagnosticsJson], { type: "application/json" }), message.filename);

  // No explicit Content-Type: fetch sets the multipart boundary itself.
  const response = await fetchImpl(webhookUrl, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new DiscordDeliveryError(`Discord webhook responded with status ${response.status}.`, response.status);
  }
  await response.body?.cancel().catch(() => undefined);
}

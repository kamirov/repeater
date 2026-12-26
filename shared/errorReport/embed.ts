import { clip } from "./scrub.js";
import type { Breadcrumb, Diagnostics } from "./schema.js";

export const EMBED_COLOR = 0xed4245;
export const MAX_FIELD_VALUE = 1024;
export const MAX_EMBED_LENGTH = 6000;
const RECENT_ACTIONS = 6;
const MIN_FIELD_VALUE = 16;

export type EmbedField = { name: string; value: string; inline?: boolean };
export type Embed = {
  title: string;
  color: number;
  timestamp: string;
  fields: EmbedField[];
};

export type DiscordMessage = {
  payloadJson: string;
  filename: string;
  diagnosticsJson: string;
};

function toDate(iso: string): Date {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

/** `diagnostics-YYYY-MM-DDTHH-MM-SSZ.json`, from the UTC incident time. */
export function diagnosticsFilename(occurredAt: string): string {
  const stamp = toDate(occurredAt).toISOString().slice(0, 19).replace(/:/g, "-");
  return `diagnostics-${stamp}Z.json`;
}

/** Discord counts the title plus every field name and value toward its 6000 character cap. */
export function embedLength(embed: Pick<Embed, "title" | "fields">): number {
  return embed.title.length + embed.fields.reduce((sum, f) => sum + f.name.length + f.value.length, 0);
}

function describeBreadcrumb(crumb: Breadcrumb): string {
  if (crumb.action === "request") {
    return `${crumb.method ?? "GET"} ${crumb.url ?? ""} -> ${crumb.status ?? crumb.outcome ?? "unknown"}`.trim();
  }
  return [crumb.action, crumb.label].filter(Boolean).join(" ");
}

function recentActions(d: Diagnostics): string {
  const incident = toDate(d.occurredAt).getTime();
  return d.breadcrumbs
    .slice(-RECENT_ACTIONS)
    .map((crumb) => {
      const seconds = Math.max(0, (incident - toDate(crumb.at).getTime()) / 1000);
      return `-${seconds.toFixed(1)}s · ${describeBreadcrumb(crumb)}`;
    })
    .join("\n");
}

function fitEmbed(embed: Embed): Embed {
  let overflow = embedLength(embed) - MAX_EMBED_LENGTH;
  while (overflow > 0) {
    const longest = embed.fields.reduce((a, b) => (b.value.length > a.value.length ? b : a));
    if (longest.value.length <= MIN_FIELD_VALUE) break;
    longest.value = clip(longest.value, Math.max(MIN_FIELD_VALUE, longest.value.length - overflow));
    overflow = embedLength(embed) - MAX_EMBED_LENGTH;
  }
  return embed;
}

/** Builds the Discord webhook payload (embed) and the diagnostics attachment for a report. */
export function buildDiscordMessage(d: Diagnostics): DiscordMessage {
  const filename = diagnosticsFilename(d.occurredAt);
  const diagnosticsJson = JSON.stringify(d, null, 2);

  const fields: EmbedField[] = [
    { name: "Incident", value: d.incidentId },
    { name: "Source", value: d.source, inline: true },
    { name: "Kind", value: d.kind, inline: true },
    { name: "Environment", value: d.environment, inline: true },
    { name: "Build", value: d.build },
    { name: "Route", value: d.route ?? "" },
    { name: "Error", value: `${d.name}: ${d.message}` },
    {
      name: "Request",
      value: d.request ? `${d.request.method} ${d.request.url} -> ${d.request.status ?? d.request.outcome}` : "",
    },
    { name: "Recent actions", value: d.kind === "browser" ? recentActions(d) : "" },
    { name: "Diagnostics", value: `Full diagnostics attached as ${filename} (formatted JSON).` },
  ]
    // Discord rejects empty field values, so only send fields that have one.
    .filter((field) => field.value.trim().length > 0)
    .map((field) => ({ ...field, value: clip(field.value, MAX_FIELD_VALUE) }));

  const embed = fitEmbed({
    title: "Error report",
    color: EMBED_COLOR,
    timestamp: toDate(d.occurredAt).toISOString(),
    fields,
  });

  return {
    filename,
    diagnosticsJson,
    payloadJson: JSON.stringify({
      embeds: [embed],
      // Error text is untrusted; never let it ping anyone.
      allowed_mentions: { parse: [] },
      attachments: [{ id: 0, filename }],
    }),
  };
}

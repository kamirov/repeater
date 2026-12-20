/**
 * Privacy scrubbing shared by the browser, the API reporter and the
 * `/api/error-report` endpoint. Everything here is pure and never throws.
 */

export const REDACTED = "[redacted]";

const MAX_DEPTH = 8;
const URL_KEYS = new Set(["url", "route", "previousRoute", "from", "to"]);
const SENSITIVE_KEY = /pass(?:word|wd)|token|secret|api[-_]?key|authorization|cookie|credential/i;

const DISCORD_WEBHOOK = /https?:\/\/(?:[a-z0-9-]+\.)*discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/[^\s"'<>)]*/gi;
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]{1,200}(?::[^\s/@]{0,200})?@/gi;
const ANY_URL = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>()]+/gi;
const BEARER = /\bBearer\s+[\w.~+/=-]+/gi;
const JWT = /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/g;
// Bounded quantifiers keep this linear on adversarial input.
const KEY_VALUE =
  /\b([\w.-]{0,40}(?:password|passwd|pwd|token|secret|api[-_ ]?key|apikey|authorization)[\w.-]{0,40})(["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|(?:(?:Bearer|Basic|Token)\s+)?[^\s,;&"'}\])]+)/gi;
const EMAIL = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,}/g;

/** Truncates to at most `max` characters, ending in an ellipsis and never splitting a surrogate pair. */
export function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  if (max <= 1) return "…".slice(0, Math.max(0, max));
  let end = max - 1;
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${value.slice(0, end)}…`;
}

function stripUrlTail(token: string): string {
  const index = token.search(/[?#]/);
  if (index === -1) return token;
  // Keep a trailing ":line:column" from stack frames such as "app.js?v=1:10:5".
  const position = token.match(/(?::\d+){1,2}$/)?.[0] ?? "";
  return token.slice(0, index) + position;
}

/** Removes secrets and personal data from free text. */
export function scrubString(input: string): string {
  if (typeof input !== "string") return "";
  return input
    .replace(DISCORD_WEBHOOK, "[discord-webhook]")
    .replace(URL_CREDENTIALS, `$1${REDACTED}@`)
    .replace(ANY_URL, stripUrlTail)
    .replace(BEARER, `Bearer ${REDACTED}`)
    .replace(JWT, "[jwt]")
    .replace(KEY_VALUE, `$1$2${REDACTED}`)
    .replace(EMAIL, "[email]");
}

/** Reduces a URL to origin + path (or just the path when relative): no credentials, query string or hash. */
export function scrubUrl(input: string): string {
  if (typeof input !== "string") return "";
  try {
    const parsed = new URL(input, "http://placeholder.invalid");
    const absolute = /^[a-z][a-z0-9+.-]*:/i.test(input);
    if (!absolute) return scrubString(parsed.pathname);
    if (parsed.origin === "null") throw new Error("opaque origin");
    return scrubString(`${parsed.origin}${parsed.pathname}`);
  } catch {
    const cut = input.search(/[?#]/);
    return scrubString(cut === -1 ? input : input.slice(0, cut));
  }
}

/** Recursively scrubs strings, strips URL-ish fields and redacts sensitive keys. */
export function sanitizeValue(value: unknown, depth = 0, key?: string): unknown {
  if (typeof value === "string") return key && URL_KEYS.has(key) ? scrubUrl(value) : scrubString(value);
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, depth + 1, key));
  const result: Record<string, unknown> = {};
  for (const [name, child] of Object.entries(value)) {
    result[name] = SENSITIVE_KEY.test(name) && child != null ? REDACTED : sanitizeValue(child, depth + 1, name);
  }
  return result;
}

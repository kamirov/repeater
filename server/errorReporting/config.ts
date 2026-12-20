export const WEBHOOK_ENV_VAR = "ERROR_REPORT_DISCORD_WEBHOOK_URL";

const WEBHOOK_PATH = /^\/api(?:\/v\d+)?\/webhooks\/[^/]+\/[^/]+$/;

/** Returns the trimmed URL if it is a Discord incoming webhook URL, otherwise null. */
export function parseDiscordWebhookUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const discordHost = host === "discord.com" || host === "discordapp.com" || /\.(?:discord|discordapp)\.com$/.test(host);
    if (url.protocol !== "https:" || !discordHost || url.username || url.password) return null;
    return WEBHOOK_PATH.test(url.pathname) ? value : null;
  } catch {
    return null;
  }
}

type Env = Record<string, string | undefined>;

/**
 * Reads the webhook URL on every call (so config changes and test overrides are
 * honoured) and logs one warning per distinct problem instead of crashing.
 */
export function createWebhookResolver({
  env = () => process.env,
  warn = (message: string) => console.warn(message),
}: { env?: () => Env; warn?: (message: string) => void } = {}) {
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string) => {
    if (warned.has(key)) return;
    warned.add(key);
    try {
      warn(message);
    } catch {
      // Logging must never break reporting.
    }
  };

  return function getWebhookUrl(): string | null {
    const raw = env()[WEBHOOK_ENV_VAR];
    if (!raw?.trim()) {
      warnOnce("unset", `Error reporting is disabled: ${WEBHOOK_ENV_VAR} is not set.`);
      return null;
    }
    const url = parseDiscordWebhookUrl(raw);
    if (!url) {
      warnOnce("invalid", `Error reporting is disabled: ${WEBHOOK_ENV_VAR} is not a Discord webhook URL.`);
      return null;
    }
    return url;
  };
}

export const getWebhookUrl = createWebhookResolver();

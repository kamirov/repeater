/** Sliding-window rate limiting and duplicate suppression, in memory and clock-injectable. */

type Clock = () => number;

export function createRateLimiter({
  max,
  windowMs,
  now = Date.now,
  maxKeys = 10_000,
}: {
  max: number;
  windowMs: number;
  now?: Clock;
  maxKeys?: number;
}) {
  const hits = new Map<string, number[]>();

  function prune(current: number) {
    for (const [key, times] of hits) {
      if (times.length === 0 || current - times[times.length - 1] >= windowMs) hits.delete(key);
    }
    // Leave room for the key about to be inserted.
    while (hits.size >= maxKeys) {
      const oldest = hits.keys().next().value;
      if (oldest === undefined) break;
      hits.delete(oldest);
    }
  }

  return {
    /** Records a hit and returns false when `key` is over its limit (the rejected hit is not recorded). */
    take(key: string): boolean {
      const current = now();
      if (hits.size >= maxKeys && !hits.has(key)) prune(current);
      const times = (hits.get(key) ?? []).filter((time) => current - time < windowMs);
      if (times.length >= max) {
        hits.set(key, times);
        return false;
      }
      times.push(current);
      hits.set(key, times);
      return true;
    },
    /** Gives back the most recent hit for `key` (a reservation that was never used). */
    refund(key: string): void {
      hits.get(key)?.pop();
    },
    size: () => hits.size,
  };
}

export type FloodVerdict = "send" | "duplicate" | "rate-limited";

/**
 * Decides whether an incident should be delivered: identical incidents are
 * suppressed for `dedupeMs`, distinct ones are limited to `maxPerMinute`.
 * Duplicates never consume the rate limit.
 */
export function createFloodControl({
  maxPerMinute,
  dedupeMs = 60_000,
  now = Date.now,
  maxSeen = 500,
}: {
  maxPerMinute: number;
  dedupeMs?: number;
  now?: Clock;
  maxSeen?: number;
}) {
  const seen = new Map<string, number>();
  const limiter = createRateLimiter({ max: maxPerMinute, windowMs: 60_000, now, maxKeys: 1 });

  return {
    check(key: string): FloodVerdict {
      const current = now();
      if (seen.size >= maxSeen) {
        for (const [existing, at] of seen) if (current - at >= dedupeMs) seen.delete(existing);
        while (seen.size >= maxSeen) {
          const oldest = seen.keys().next().value;
          if (oldest === undefined) break;
          seen.delete(oldest);
        }
      }
      const previous = seen.get(key);
      if (previous !== undefined && current - previous < dedupeMs) return "duplicate";
      if (!limiter.take("all")) return "rate-limited";
      seen.set(key, current);
      return "send";
    },
    /** Undoes a `check` that returned "send" for a report that was then rejected before any delivery attempt. */
    cancel(key: string) {
      if (seen.delete(key)) limiter.refund("all");
    },
    /** Lets a failed delivery be retried before the dedupe window ends. */
    forget(key: string) {
      seen.delete(key);
    },
  };
}

export function incidentKey({ kind, name, message, route }: { kind: string; name: string; message: string; route?: string }) {
  return `${kind}|${name}|${message}|${route ?? ""}`;
}

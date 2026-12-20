import { LIMITS, type Breadcrumb } from "../../../shared/errorReport/schema";
import { clip, sanitizeValue, scrubString } from "../../../shared/errorReport/scrub";

export const MAX_BREADCRUMBS = LIMITS.breadcrumbs;

export type BreadcrumbDetail = Partial<Pick<Breadcrumb, "label" | "method" | "url" | "status" | "outcome" | "durationMs">>;

/**
 * Fixed-size trail of what the user and the app did recently. Old entries fall
 * off the front; `omitted` says how many so reports can tell the trail is partial.
 */
export function createBreadcrumbBuffer({ max = MAX_BREADCRUMBS, now = Date.now }: { max?: number; now?: () => number } = {}) {
  const crumbs: Breadcrumb[] = [];
  let sequence = 0;

  return {
    add(action: string, detail: BreadcrumbDetail = {}): void {
      try {
        const clean = sanitizeValue(detail) as BreadcrumbDetail;
        const crumb: Breadcrumb = {
          at: new Date(now()).toISOString(),
          action: clip(scrubString(action), LIMITS.short),
          sequence: sequence++,
        };
        if (clean.label != null) crumb.label = clip(clean.label, LIMITS.label);
        if (clean.method != null) crumb.method = clip(clean.method, 16);
        if (clean.url != null) crumb.url = clip(clean.url, LIMITS.url);
        if (clean.status !== undefined) crumb.status = clean.status;
        if (clean.outcome != null) crumb.outcome = clip(clean.outcome, LIMITS.short);
        if (clean.durationMs != null) crumb.durationMs = clean.durationMs;
        crumbs.push(crumb);
        if (crumbs.length > max) crumbs.shift();
      } catch {
        // A breadcrumb must never break the app.
      }
    },
    snapshot(): { breadcrumbs: Breadcrumb[]; omitted: number } {
      return { breadcrumbs: crumbs.map((crumb) => ({ ...crumb })), omitted: sequence - crumbs.length };
    },
  };
}

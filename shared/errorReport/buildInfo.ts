export type ReportEnvironment = "prd" | "preview" | "dev";

/** Maps Vercel's `VERCEL_ENV` to the environment names used in reports. */
export function resolveEnvironment(vercelEnv: string | undefined): ReportEnvironment {
  if (vercelEnv === "production") return "prd";
  if (vercelEnv === "preview") return "preview";
  return "dev";
}

export function shortSha(sha: string | undefined): string {
  const trimmed = (sha ?? "").trim();
  return /^[0-9a-f]{7,40}$/i.test(trimmed) ? trimmed.slice(0, 7).toLowerCase() : "unknown";
}

import type { ReportEnvironment } from "../../../shared/errorReport/buildInfo";

export type BuildInfo = { sha: string; environment: ReportEnvironment };

/** Git short SHA and environment, injected at build time. Falls back for tests and ad-hoc runs. */
export const BUILD_INFO: BuildInfo = {
  sha: typeof __BUILD_SHA__ === "string" && __BUILD_SHA__ ? __BUILD_SHA__ : "unknown",
  environment: typeof __BUILD_ENV__ === "string" && __BUILD_ENV__ ? __BUILD_ENV__ : "dev",
};

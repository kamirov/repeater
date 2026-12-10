import { describe, expect, it } from "vitest";

import { buildSteps } from "./vercel-build.mjs";

describe("buildSteps", () => {
  it("migrates the database before building a production deployment", () => {
    expect(buildSteps({ VERCEL_ENV: "production", DATABASE_URL_UNPOOLED: "postgresql://db" })).toEqual(["db:migrate", "build"]);
    expect(buildSteps({ VERCEL_ENV: "production", DATABASE_URL: "postgresql://db" })).toEqual(["db:migrate", "build"]);
  });

  it("fails a production build that has no database URL instead of skipping migrations", () => {
    expect(() => buildSteps({ VERCEL_ENV: "production" })).toThrow(/DATABASE_URL/);
  });

  it("only builds preview and local deployments", () => {
    expect(buildSteps({ VERCEL_ENV: "preview", DATABASE_URL: "postgresql://db" })).toEqual(["build"]);
    expect(buildSteps({})).toEqual(["build"]);
  });
});

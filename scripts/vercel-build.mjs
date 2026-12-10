import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/**
 * Vercel build entry point: applies pending database migrations for production
 * deployments, then builds the app. A failed migration fails the build, so the
 * new code is never deployed against a schema it does not expect.
 */

/** Returns the pnpm script names to run, in order, for the given environment. */
export function buildSteps(env) {
  if (env.VERCEL_ENV !== "production") return ["build"];
  if (!env.DATABASE_URL_UNPOOLED && !env.DATABASE_URL) {
    throw new Error(
      "Production builds apply database migrations, but neither DATABASE_URL_UNPOOLED nor DATABASE_URL is set for the build.",
    );
  }
  return ["db:migrate", "build"];
}

function run(script) {
  const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  console.log(`\n> pnpm ${script}`);
  const result = spawnSync(command, [script], { stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`pnpm ${script} exited with code ${result.status ?? "unknown"}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const steps = buildSteps(process.env);
    if (!steps.includes("db:migrate")) {
      console.log(`Skipping database migrations for the ${process.env.VERCEL_ENV ?? "local"} build.`);
    }
    for (const step of steps) run(step);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

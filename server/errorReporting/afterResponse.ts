import type { VercelResponse } from "@vercel/node";

const VERCEL_REQUEST_CONTEXT = Symbol.for("@vercel/request-context");

/**
 * Keeps a serverless invocation alive until `promise` settles, using the same
 * request-context hook as `@vercel/functions`' `waitUntil` (which needs Node 22+,
 * newer than this project's minimum). Outside Vercel it does nothing.
 */
export function vercelWaitUntil(promise: Promise<unknown>): void {
  try {
    const context = (globalThis as Record<symbol, { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined } | undefined>)[
      VERCEL_REQUEST_CONTEXT
    ];
    context?.get?.()?.waitUntil?.(promise);
  } catch {
    // Reporting is best-effort.
  }
}

/**
 * Runs `task` once the response has been flushed to the client, so reporting adds
 * no latency. The wrapping promise is registered right away so the platform does
 * not freeze the invocation before the task completes. Never throws.
 */
export function runAfterResponse(
  response: Pick<VercelResponse, "writableFinished" | "once">,
  task: () => Promise<unknown>,
  register: (promise: Promise<unknown>) => void = vercelWaitUntil,
): void {
  try {
    const done = new Promise<void>((resolve) => {
      let started = false;
      const run = () => {
        if (started) return;
        started = true;
        try {
          task().then(
            () => resolve(),
            () => resolve(),
          );
        } catch {
          resolve();
        }
      };
      if (response.writableFinished === true || typeof response.once !== "function") {
        run();
      } else {
        response.once("finish", run);
        // The client may disconnect before the response finishes.
        response.once("close", run);
      }
    });
    register(done);
  } catch {
    // Reporting is best-effort.
  }
}

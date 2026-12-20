export type NormalizedError = { name: string; message: string; stack?: string };

/** Turns anything that can be thrown into a name/message/stack triple. Never throws. */
export function normalizeError(value: unknown): NormalizedError {
  try {
    if (value !== null && typeof value === "object" && typeof (value as { message?: unknown }).message === "string") {
      const error = value as { name?: unknown; message: string; stack?: unknown };
      return {
        name: typeof error.name === "string" && error.name ? error.name : "Error",
        message: error.message,
        stack: typeof error.stack === "string" ? error.stack : undefined,
      };
    }
    if (typeof value === "string") return { name: "UnknownError", message: value };
    let message: string;
    try {
      message = JSON.stringify(value) ?? String(value);
    } catch {
      message = String(value);
    }
    return { name: "UnknownError", message };
  } catch {
    return { name: "UnknownError", message: "Unserializable error" };
  }
}

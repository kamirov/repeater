/** The slice of the Web Crypto API this needs; keeps the file usable under both the DOM and Node typings. */
export type CryptoLike = { randomUUID?: () => string; getRandomValues?: (array: Uint8Array) => unknown };

/** RFC 4122 v4 UUID. `crypto.randomUUID` only exists in secure contexts, so fall back gracefully. */
export function createUuid(cryptoImpl: CryptoLike | undefined = (globalThis as { crypto?: CryptoLike }).crypto): string {
  try {
    if (typeof cryptoImpl?.randomUUID === "function") return cryptoImpl.randomUUID();
  } catch {
    // fall through
  }
  const bytes = new Uint8Array(16);
  try {
    if (typeof cryptoImpl?.getRandomValues === "function") cryptoImpl.getRandomValues(bytes);
    else throw new Error("no crypto");
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

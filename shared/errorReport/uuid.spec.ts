import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createUuid, type CryptoLike } from "./uuid";

describe("createUuid", () => {
  it("produces valid, unique v4 UUIDs even without crypto.randomUUID", () => {
    const fallback = { getRandomValues: (a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } };
    const ids = Array.from({ length: 50 }, () => createUuid(fallback as CryptoLike));
    for (const id of ids) expect(z.uuid().safeParse(id).success).toBe(true);
    expect(new Set(ids).size).toBe(50);
  });

  it("uses crypto.randomUUID when available and survives a missing crypto", () => {
    expect(createUuid({ randomUUID: () => "11111111-1111-4111-8111-111111111111" } as CryptoLike)).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(z.uuid().safeParse(createUuid(undefined)).success).toBe(true);
  });
});

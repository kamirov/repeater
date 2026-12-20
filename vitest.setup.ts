import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

// Tests must never reach a real Discord webhook, whatever the developer's shell
// or .env file contains. Individual tests opt in by passing their own URL/fetch.
const WEBHOOK_ENV_VAR = "ERROR_REPORT_DISCORD_WEBHOOK_URL";
delete process.env[WEBHOOK_ENV_VAR];

const hasDom = typeof window !== "undefined";

afterEach(() => {
  if (hasDom) {
    cleanup();
    window.localStorage.clear();
  }
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

beforeEach(() => {
  delete process.env[WEBHOOK_ENV_VAR];
  if (!hasDom) return;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

if (hasDom) {
  class ResizeObserverMock {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }

  Object.defineProperty(window, "ResizeObserver", {
    writable: true,
    value: ResizeObserverMock,
  });

  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    writable: true,
    value: vi.fn(),
  });
}

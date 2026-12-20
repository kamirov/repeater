import { execSync } from "node:child_process";
import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

import { createDevApiMiddleware } from "./server/devMiddleware.js";
import { resolveEnvironment, shortSha } from "./shared/errorReport/buildInfo.js";

function repeaterApiPlugin(): Plugin {
  return {
    name: "repeater-api",
    configureServer(server) {
      server.middlewares.use(createDevApiMiddleware());
    },
  };
}

/** Short git SHA for error reports: Vercel provides it; locally ask git. */
function buildSha(): string {
  const fromEnv = shortSha(process.env.VERCEL_GIT_COMMIT_SHA);
  if (fromEnv !== "unknown") return fromEnv;
  try {
    return shortSha(execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString());
  } catch {
    return "unknown";
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  for (const [key, value] of Object.entries(env)) {
    process.env[key] ??= value;
  }

  return {
    define: {
      __BUILD_SHA__: JSON.stringify(buildSha()),
      __BUILD_ENV__: JSON.stringify(resolveEnvironment(process.env.VERCEL_ENV)),
    },
    plugins: [repeaterApiPlugin(), react(), tailwindcss()],
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "./src"),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            react: ["react", "react-dom", "zustand"],
            interactions: [
              "@dnd-kit/core",
              "@dnd-kit/sortable",
              "@dnd-kit/utilities",
            ],
            primitives: [
              "@radix-ui/react-alert-dialog",
              "@radix-ui/react-dialog",
              "@radix-ui/react-dropdown-menu",
              "@radix-ui/react-label",
              "@radix-ui/react-slot",
              "@radix-ui/react-tooltip",
            ],
          },
        },
      },
    },
  };
});

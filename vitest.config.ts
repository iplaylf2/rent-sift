import { existsSync } from "node:fs";
import { join } from "node:path";

import { defineConfig } from "vitest/config";

const localEnv = join(import.meta.dirname, ".env.local");

export default defineConfig({
  envDir: false,
  test: {
    reporters: ["minimal"],
    allowOnly: false,
    projects: [
      {
        test: {
          name: "unit",
          include: ["{apps,packages}/*/test/**/*.test.{ts,tsx}"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["{apps,packages}/*/test/**/*.integration.{ts,tsx}"],
          pool: "forks",
          execArgv: existsSync(localEnv) ? [`--env-file=${localEnv}`] : [],
          testTimeout: 30000,
        },
      },
    ],
  },
});

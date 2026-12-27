import { resolve } from "node:path";

import { build } from "vite";

export async function buildUI(outDir: string) {
  await build({
    configFile: resolve(import.meta.dirname, "../vite.config.ts"),
    configLoader: "native",
    logLevel: "warn",
    build: { outDir },
  });
}

import { resolve } from "node:path";

import { build } from "vite";

export async function buildUI(outDir: string) {
  await build({
    root: resolve(import.meta.dirname, "../../renderer"),
    configLoader: "native",
    logLevel: "warn",
    build: { outDir },
  });
}

import { resolve } from "node:path";

import solid from "@solidjs/vite-plugin";
import { build } from "vite";

export async function buildUI(outDir: string) {
  await build({
    root: resolve(import.meta.dirname, "../ui"),
    configFile: false,
    publicDir: false,
    envDir: false,
    plugins: [solid()],
    logLevel: "warn",
    build: {
      outDir,
      emptyOutDir: true,
      target: "esnext",
      modulePreload: false,
      license: { fileName: "licenses.md" },
      // The private desktop context serves only these two assets and index.html.
      rolldownOptions: { output: { entryFileNames: "app.js", assetFileNames: "app[extname]" } },
    },
  });
}

if (import.meta.main) await buildUI(resolve(import.meta.dirname, "../dist/ui"));

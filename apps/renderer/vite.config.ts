import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  envDir: false,
  plugins: [solid()],
  build: {
    emptyOutDir: true,
    target: "esnext",
    modulePreload: false,
    license: { fileName: "licenses.md" },
    // The desktop context serves only these two assets and index.html.
    rolldownOptions: { output: { entryFileNames: "app.js", assetFileNames: "app[extname]" } },
  },
});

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
    rolldownOptions: {
      output: {
        entryFileNames: "app.js",
        chunkFileNames: "[name].js",
        assetFileNames: "app[extname]",
      },
    },
  },
});

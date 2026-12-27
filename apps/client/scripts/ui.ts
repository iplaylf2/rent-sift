import { copyFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

export async function buildUI(outdir: string) {
  const source = resolve(import.meta.dirname, "../ui");
  await build({
    entryPoints: [join(source, "app.tsx"), join(source, "app.css")],
    bundle: true,
    outdir,
    minify: true,
    format: "esm",
    target: "esnext",
    jsx: "automatic",
    jsxImportSource: "preact",
    legalComments: "eof",
  });
  copyFileSync(join(source, "index.html"), join(outdir, "index.html"));
  for (const name of ["preact", "lucide-preact"]) {
    copyFileSync(
      resolve(import.meta.dirname, "../node_modules", name, "LICENSE"),
      join(outdir, `${name}-LICENSE.txt`),
    );
  }
}

if (import.meta.main) await buildUI(resolve(import.meta.dirname, "../dist/ui"));

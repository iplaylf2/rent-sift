import { fileURLToPath } from "node:url";

import { Catalog } from "@rent-sift/catalog";

import { openDesktop } from "./window.ts";

if (import.meta.main) {
  using db = new Catalog();
  const dir = fileURLToPath(
    new URL(
      import.meta.filename.endsWith(".ts") ? "../../renderer/dist/" : "./ui/",
      import.meta.url,
    ),
  );
  const { closed } = await openDesktop(dir, db);
  await closed;
}

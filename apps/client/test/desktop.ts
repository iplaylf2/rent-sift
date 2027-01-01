import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Catalog } from "@rent-sift/catalog";
import type { Listing } from "@rent-sift/rentals";
import { afterAll, beforeAll } from "vitest";

import { buildUI } from "../scripts/ui.ts";
import { RentalBrowser } from "../src/browser.ts";
import { browserProfile } from "../src/profile.ts";
import { openDesktop } from "../src/window.ts";

const assets = mkdtempDisposableSync(join(tmpdir(), "rent-sift-assets-"));
const ui = join(assets.path, "ui");
beforeAll(() => buildUI(ui));
afterAll(() => assets[Symbol.dispose]());

export async function desktop(
  db: Catalog,
  browser = new RentalBrowser(() => db, browserProfile(assets.path, true)),
) {
  const { page, closed } = await openDesktop(ui, db, true, browser);
  page.setDefaultTimeout(4000);
  return {
    page,
    button: (name: string) => page.getByRole("button", { name, exact: true }),
    async [Symbol.asyncDispose]() {
      await page.close();
      await closed;
    },
  };
}

export const listing: Listing = {
  url: "https://hz.lianjia.com/zufang/HZ101.html",
  title: "整租 · 西湖",
  details: "南北",
  platform: "lianjia",
  city: "杭州",
  monthlyRent: 3200,
  rentalType: "整租",
  bedrooms: null,
};

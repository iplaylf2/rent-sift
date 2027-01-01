import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Catalog } from "@rent-sift/catalog";
import type { BrowserContext } from "patchright";
import { test } from "vitest";

import { browserProfile } from "../src/profile.ts";
import { html } from "./session.ts";

test("exclusive profiles retain logins until cleared without deleting the catalog", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-profile-"));
  using db = new Catalog(join(dir.path, "rentals.sqlite3"));
  db.setPreferences({ filters: { city: "北京" } }, null);
  const url = "https://bj.lianjia.com/zufang/";
  const profile = browserProfile(dir.path, true);
  const other = browserProfile(dir.path, true);
  assert.equal(other.status(), "idle");
  async function visit(context: BrowserContext) {
    await context.setOffline(true);
    await context.route("**/*", (route) => route.fulfill(html("合成列表")));
    const [page] = context.pages();
    assert.ok(page);
    assert.equal(page.url(), "about:blank");
    await page.goto(url);
    return page;
  }
  {
    await using context = await profile.launch();
    const page = await visit(context);
    await page.evaluate(() => {
      document.cookie = "demo=yes; Max-Age=3600; Secure; Path=/";
      localStorage.setItem("user", "demo");
    });
    assert.equal(other.status(), "external");
    await assert.rejects(other.launch(), /使用/);
    await assert.rejects(other.clear(), /使用/);
  }

  async function restored() {
    await using context = await profile.launch();
    const page = await visit(context);
    return await page.evaluate(() => [document.cookie, localStorage.getItem("user")]);
  }
  assert.equal(other.status(), "saved");
  assert.deepEqual(await restored(), ["demo=yes", "demo"]);
  await other.clear();
  assert.equal(other.status(), "idle");
  assert.deepEqual(await restored(), ["", null]);
  assert.deepEqual(db.getPreferences(), { filters: { city: "北京" } });
});

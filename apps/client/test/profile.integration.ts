import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Catalog } from "@rent-sift/catalog";
import { test } from "vitest";

import { RentalBrowser } from "../src/browser.ts";
import { browserProfile } from "../src/profile.ts";
import { html } from "./session.ts";

test("desktop and MCP can take turns using a login until it is cleared", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-profile-"));
  using db = new Catalog(join(dir.path, "rentals.sqlite3"));
  db.setPreferences({ filters: { city: "北京" } }, null);
  const url = "https://bj.lianjia.com/zufang/";
  const profile = browserProfile(dir.path, true);
  const other = browserProfile(dir.path, true);
  assert.equal(other.status(), "idle");
  async function launch() {
    const context = await profile.launch();
    await context.route("**/*", (route) => route.fulfill(html("<body>合成列表</body>")));
    return context;
  }
  {
    await using context = await launch();
    const client = new RentalBrowser(() => db, { ...profile, launch: async () => context });
    assert.equal((await client.open(url)).state, "ready");
    assert.equal(context.pages().length, 1);
    const [page] = context.pages();
    assert.ok(page);
    await page.evaluate(() => {
      document.cookie = "demo=yes; Max-Age=3600; Secure; Path=/";
      localStorage.setItem("user", "demo");
    });
    assert.equal(other.status(), "external");
    assert.equal((await client.status()).mode, "active");
    await assert.rejects(other.launch(), /使用/);
    await assert.rejects(other.clear(), /使用/);
  }

  async function restored() {
    await using reopened = await launch();
    const [page] = reopened.pages();
    assert.ok(page);
    assert.equal(page.url(), "about:blank");
    await page.goto(url);
    return await page.evaluate(() => [document.cookie, localStorage.getItem("user")]);
  }
  assert.equal(other.status(), "saved");
  assert.deepEqual(await restored(), ["demo=yes", "demo"]);
  await other.clear();
  assert.equal(other.status(), "idle");
  assert.deepEqual(await restored(), ["", null]);
  assert.deepEqual(db.getPreferences(), { filters: { city: "北京" } });
});

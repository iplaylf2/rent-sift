import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Catalog } from "@rent-sift/catalog";
import { chromium } from "patchright";
import { beforeAll, test } from "vitest";

import { buildUI } from "../scripts/ui.ts";
import { RentalBrowser } from "../src/browser.ts";
import { openDesktop } from "../src/window.ts";

let ui: string;
beforeAll(async () => {
  const dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-assets-"));
  ui = join(dir.path, "ui");
  try {
    await buildUI(ui);
  } catch (error) {
    dir[Symbol.dispose]();
    throw error;
  }
  return () => dir[Symbol.dispose]();
});

test("desktop uses a private demo and saves only after manual verification", async (t) => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-ui-"));
  const source = await chromium.launch();
  t.onTestFinished(() => source.close());
  const context = await source.newContext();
  const card =
    '<div class="listCon"><h3 class="listTit"><a href="/zufang/123.html">整租·中庭</a></h3><div class="jia"><p class="redC">3500元/月</p></div></div>';
  let requests = 0;
  await context.route("**/*", (route) => {
    requests++;
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `${card}<div role="dialog">安全验证</div>`,
    });
  });
  using db = new Catalog(join(dir.path, "rentals.sqlite3"));
  const browser = new RentalBrowser(
    () => db,
    async () => context,
  );
  const { page, closed } = await openDesktop(ui, db, true, browser);
  page.setDefaultTimeout(4000);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await button("浏览示例").click();
    await page.locator("tbody tr").first().waitFor();
    assert.equal(await page.locator("tbody tr").count(), 20);
    await button("下一页").click();
    await page.getByText("2 / 2").waitFor();
    await page.getByLabel("月租上限").fill("3000");
    await page.getByText("1 / 1").waitFor();
    const prices = await page.locator("td.price").allTextContents();
    assert.ok(
      prices.length > 0 && prices.every((price) => Number(price.replace(/[¥,]/g, "")) <= 3000),
    );
    await button("示例数据 · 退出").click();
    await button("浏览示例").waitFor();
    assert.equal(db.search().metrics.total, 0);
    await button("采集房源").first().click();
    await page.getByLabel("列表网址").fill("https://hz.5i5j.com/zufang/");
    await button("打开列表").click();
    await page.getByText(/请在原窗口检查访问状态/).waitFor();
    await button("保存当前房源").click();
    await page.getByText("本次保存或更新 0 套房源").waitFor();
    assert.equal(db.search().metrics.total, 0);

    const tab = context.pages()[0];
    assert.ok(tab);
    await tab.setContent(card);
    assert.equal((await browser.collect({}, false)).saved, 0);
    assert.equal((await browser.collect({ maxRent: 3000 }, true)).saved, 0);
    assert.equal(db.search().metrics.total, 0);
    await button("保存当前房源").click();
    await page.getByText("本次保存或更新 1 套房源").waitFor();
    await button("关闭").click();
    assert.equal(db.search().metrics.total, 1);
    assert.equal(requests, 1);

    await button("收藏").click();
    await button("取消收藏").waitFor();
    assert.equal(db.search({ starred: true }).metrics.total, 1);
    const item = db.search().items[0];
    assert.ok(item);
    db.save([{ ...item, monthlyRent: 3300 }]);
    await button("降价房源").click();
    await page.getByText("¥200", { exact: true }).waitFor();
    await page.getByText("整租·中庭").click();
    await page.locator(".history").getByText("¥3,500").waitFor();
    await button("移出房源库").click();
    await button("确认删除房源和租金记录").click();
    await button("浏览示例").waitFor();
    assert.equal(db.search().metrics.total, 0);
    assert.equal(requests, 1);
  } finally {
    await page.close();
    await closed;
  }
});

test("filters keep focus and update the list and chart together", async () => {
  using db = new Catalog(":memory:");
  const listing = {
    url: "https://hz.lianjia.com/zufang/HZ101.html",
    title: "整租 · 西湖",
    details: "南北",
    platform: "lianjia",
    city: "杭州",
    monthlyRent: 3200,
  };
  db.save([
    listing,
    {
      ...listing,
      url: "https://hz.5i5j.com/zufang/102.html",
      platform: "5i5j",
      monthlyRent: 3800,
    },
    {
      ...listing,
      url: "https://bj.lianjia.com/zufang/BJ103.html",
      title: "朝阳",
      city: "北京",
      monthlyRent: 5900,
    },
  ]);
  const { page, closed } = await openDesktop(ui, db, true);
  page.setDefaultTimeout(4000);
  const median = page.locator(".median .big");
  try {
    await median.getByText(/3,800/).waitFor();
    const search = page.getByLabel("搜索房源");
    await search.fill("西");
    await search.fill("西湖");
    await median.getByText(/3,500/).waitFor();
    assert.equal(await search.evaluate((element) => element === document.activeElement), true);
    assert.equal(await page.locator("tbody tr").count(), 2);
    await page.getByLabel("排序").selectOption("high");
    await page.locator("td.price").first().getByText("¥3,800").waitFor();
    await page.getByLabel("平台", { exact: true }).selectOption("lianjia");
    await median.getByText(/3,200/).waitFor();
    assert.equal(await page.locator("tbody tr").count(), 1);
    await page.getByLabel("城市").selectOption("北京");
    await page.getByRole("button", { name: "查看全部" }).click();
    await median.getByText(/3,800/).waitFor();
    assert.equal(await search.inputValue(), "");
    assert.equal(await page.getByLabel("城市").inputValue(), "");
    assert.equal(await page.getByLabel("平台", { exact: true }).inputValue(), "");
    assert.equal(await page.getByLabel("排序").inputValue(), "recent");
    await page.locator(".listing").first().click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
  } finally {
    await page.close();
    await closed;
  }
});

test("the window rejects unknown commands and invalid parameters before changing the catalog", async () => {
  using db = new Catalog(":memory:");
  const url = "https://hz.5i5j.com/zufang/101.html";
  db.save([
    { url, platform: "5i5j", city: "杭州", title: "整租", details: "西湖", monthlyRent: 3000 },
  ]);
  const { page, closed } = await openDesktop(ui, db, true);
  try {
    for (const body of [
      { action: "sql", params: { query: "SELECT 1" } },
      { action: "star", params: { url, starred: "yes" } },
      { action: "remove", params: { url, extra: true } },
      { action: "remove", params: { url }, extra: true },
    ]) {
      const status = await page.evaluate(
        async (input) =>
          (
            await fetch("/command", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(input),
            })
          ).status,
        body,
      );
      assert.equal(status, 400);
    }
    const { items } = db.search();
    assert.equal(items.length, 1);
    assert.equal(items[0]?.starred, 0);
  } finally {
    await page.close();
    await closed;
  }
});

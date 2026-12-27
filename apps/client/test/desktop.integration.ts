import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Catalog } from "@rent-sift/catalog";
import type { Listing, Preferences } from "@rent-sift/rentals";
import { afterAll, beforeAll, test } from "vitest";

import { buildUI } from "../scripts/ui.ts";
import type { RentalBrowser } from "../src/browser.ts";
import { openDesktop } from "../src/window.ts";
import { html, session } from "./session.ts";

const assets = mkdtempDisposableSync(join(tmpdir(), "rent-sift-assets-"));
const ui = join(assets.path, "ui");
beforeAll(() => buildUI(ui));
afterAll(() => assets[Symbol.dispose]());

async function desktop(db: Catalog, browser?: RentalBrowser) {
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

const listing: Listing = {
  url: "https://hz.lianjia.com/zufang/HZ101.html",
  title: "整租 · 西湖",
  details: "南北",
  platform: "lianjia",
  city: "杭州",
  monthlyRent: 3200,
  rentalType: "整租",
  bedrooms: null,
};

test("desktop uses a private demo and saves only after manual verification", async (t) => {
  const card =
    '<div class="listCon"><h3 class="listTit"><a href="/zufang/123.html">整租·中庭</a></h3><div class="jia"><p class="redC">3500元/月</p></div></div>';
  const { client, context, requests, db } = await session(t, (route) =>
    route.fulfill(html(`${card}<div role="dialog">安全验证</div>`)),
  );
  await using app = await desktop(db, client);
  const { page, button } = app;
  await button("浏览示例").click();
  await button("下一页").click();
  await button("上一页").and(page.locator(":enabled")).waitFor();
  await page.getByLabel("月租上限").fill("3000");
  await button("上一页").and(page.locator(":disabled")).waitFor();
  const prices = await page.locator("td.price").allTextContents();
  assert.ok(
    prices.length > 0 && prices.every((price) => Number(price.replace(/[¥,]/g, "")) <= 3000),
  );
  await button("示例数据 · 退出").click();
  await button("浏览示例").waitFor();
  await button("采集房源").click();
  await page.getByLabel("列表网址").fill("https://hz.5i5j.com/zufang/");
  await button("打开列表").click();
  await page.getByText(/原窗口.*验证/).waitFor();
  await button("保存当前房源").click();
  await page.getByText("已保存或更新 0 套房源").waitFor();
  assert.equal(db.search().metrics.total, 0);

  const tab = context.pages()[0];
  assert.ok(tab);
  await tab.setContent(card);
  await button("保存当前房源").click();
  await page.getByText("已保存或更新 1 套房源").waitFor();
  await button("关闭").click();
  await button("收藏").click();
  await button("取消收藏").waitFor();
  const item = db.search({ starred: true }).items[0];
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
  assert.deepEqual(requests, ["https://hz.5i5j.com/zufang/"]);
});

test("filters keep focus and update the list and chart together", async () => {
  using db = new Catalog(":memory:");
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
  await using app = await desktop(db);
  const { page } = app;
  const median = page.locator(".median .big");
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
  await page.getByLabel("平台", { exact: true }).selectOption("");
  await median.getByText(/3,500/).waitFor();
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
});

test("the window rejects unknown commands and invalid parameters before changing the catalog", async () => {
  using db = new Catalog(":memory:");
  const { url } = listing;
  db.save([listing]);
  await using app = await desktop(db);
  const { page } = app;
  for (const body of [
    { action: "sql", params: { query: "SELECT 1" } },
    { action: "star", params: { url, starred: "yes" } },
    { action: "remove", params: { url, extra: true } },
    { action: "remove", params: { url }, extra: true },
    { action: "search", params: { minRent: 4000, maxRent: 3000 } },
    { action: "search", params: { order: "invalid" } },
    { action: "close", params: [] },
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
});

test("capture offers the saved city and applies only the visible hard filters", async (t) => {
  const preferences: Preferences = {
    filters: { city: "上海", rentalType: "整租", bedrooms: 2 },
    publicTransit: [{ destination: "中心站", priority: 1, maxTransfers: 0 }],
    notes: "喜欢安静的小区",
  };
  const body = ["整租·晴园 两室一厅", "合租·星园 2居室", "整租·云园 1室1厅"]
    .map(
      (title, id) =>
        `<div class="content__list--item--main">
         <p class="content__list--item--title"><a href="/zufang/SH${id}.html">${title}</a></p>
         </div>`,
    )
    .join("");
  const { client, requests, db } = await session(t, (route) => route.fulfill(html(body)));
  db.setPreferences(preferences);
  await using app = await desktop(db, client);
  const { page, button } = app;
  await button("采集房源").click();
  await button("链家 · 上海").click();
  await page.getByText("上海 · 整租 · 2 居室").waitFor();
  await page.getByText(/中心站.*优先级 1.*换乘 ≤ 0 次/).waitFor();
  await page.getByText(/喜欢安静的小区/).waitFor();
  await button("打开列表").click();
  await page.getByRole("status").waitFor();
  await button("保存当前房源").click();
  await page.getByText("已保存或更新 1 套房源").waitFor();
  assert.equal(db.search().items[0]?.title, "整租·晴园 两室一厅");
  await page.getByRole("checkbox", { name: /仅保存符合条件/ }).uncheck();
  await button("保存当前房源").click();
  await page.getByText("已保存或更新 3 套房源").waitFor();
  assert.deepEqual(db.getPreferences(), preferences);
  assert.deepEqual(requests, ["https://sh.lianjia.com/zufang/"]);
});

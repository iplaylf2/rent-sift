import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Catalog } from "@rent-sift/catalog";
import { chromium } from "patchright";
import { buildUI } from "../scripts/ui.ts";
import { RentalBrowser } from "../src/browser.ts";
import { openDesktop } from "../src/desktop.ts";

test("desktop uses a private demo and saves only after manual verification", {
  timeout: 30000,
}, async (t) => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-ui-"));
  const ui = join(dir.path, "ui");
  await buildUI(ui);
  const source = await chromium.launch();
  t.after(() => source.close());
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
    const status = await page.evaluate(
      async () =>
        (
          await fetch("/command", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "sql", query: "SELECT 1" }),
          })
        ).status,
    );
    assert.equal(status, 400);
  } finally {
    await page.close();
    await closed;
  }
});

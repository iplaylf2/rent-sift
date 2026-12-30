import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Catalog } from "@rent-sift/catalog";
import type { Listing, Preferences } from "@rent-sift/rentals";
import { afterAll, beforeAll, test, vi } from "vitest";

import { buildUI } from "../scripts/ui.ts";
import { RentalBrowser } from "../src/browser.ts";
import { browserProfile } from "../src/profile.ts";
import { openDesktop } from "../src/window.ts";
import { html, session } from "./session.ts";

const assets = mkdtempDisposableSync(join(tmpdir(), "rent-sift-assets-"));
const ui = join(assets.path, "ui");
beforeAll(() => buildUI(ui));
afterAll(() => assets[Symbol.dispose]());

async function desktop(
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
  const { client, pageAt, requests, db } = session(t, (route) =>
    route.fulfill(html(`${card}<div role="dialog">安全验证</div>`)),
  );
  await using app = await desktop(db, client);
  const { page, button } = app;
  await button("浏览示例").click();
  await button("示例数据 · 退出").waitFor();
  assert.equal(await button("导入房源").count(), 0);
  assert.equal(await button("导出房源").count(), 0);
  assert.equal(await page.locator("a.source-link").count(), 0);
  await button("下一页").click();
  await button("上一页").and(page.locator(":enabled")).waitFor();
  await page.getByLabel("月租上限").fill("3000");
  await button("上一页").and(page.locator(":disabled")).waitFor();
  const prices = await page.locator("td.price").allTextContents();
  assert.ok(
    prices.length > 0 && prices.every((price) => Number(price.replace(/[¥,]/g, "")) <= 3000),
  );
  await button("示例数据 · 退出").click();
  await button("采集房源").click();
  await page.getByText("使用列表网址").click();
  await page.getByLabel("列表网址").fill("https://hz.5i5j.com/zufang/");
  await button("打开网址").click();
  await page.getByRole("alert").filter({ hasText: "原窗口显示验证提示" }).waitFor();
  await page.getByText("我爱我家 · 杭州 · 需要验证").waitFor();
  await button("回到原站").waitFor();
  assert.ok(await button("保存当前房源").isDisabled());
  assert.equal(db.search().metrics.total, 0);

  await pageAt().setContent(card);
  await page.getByText(/我爱我家 · 房源页面已恢复/).waitFor({ timeout: 7000 });
  assert.equal(db.search().metrics.total, 0);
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

test("report readers see another session’s verification without opening the site", async (t) => {
  const list = "https://hz.lianjia.com/zufang/";
  const detail = `${list}HZ123.html`;
  const {
    db,
    profile,
    client: owner,
    newPage,
    requests,
  } = session(t, (route) =>
    route.fulfill(html(route.request().url() === list ? "列表" : "<h1>安全验证</h1>")),
  );
  const reader = new RentalBrowser(() => db, profile);
  await using app = await desktop(db, reader);
  const { button, page } = app;
  await button("找房报告").click();
  await page.getByText("还没有找房报告").waitFor();
  const originalTitle = await page.title();
  await owner.open(list);
  const tab = await newPage();
  await tab.goto(detail);
  const alert = page.getByRole("alert").filter({ hasText: "链家 · 检测到验证提示" });
  await alert.waitFor();
  assert.match(await page.title(), /待检查.*链家/);
  assert.deepEqual(reader.verification(), {
    platforms: ["lianjia"],
    recovered: [],
    external: true,
  });
  assert.match(await alert.innerText(), /自动检测/);
  const focus = vi.spyOn(tab, "bringToFront");
  await button("去验证（链家）").click();
  await vi.waitFor(() => assert.equal(focus.mock.calls.length, 1));
  await tab.setContent("房屋信息 3500 元/月");
  await page.getByText(/链家 · 房源页面已恢复/).waitFor({ timeout: 7000 });
  assert.equal(await alert.count(), 0);
  assert.equal(db.search().metrics.total, 0);
  assert.equal(await page.title(), originalTitle);
  assert.deepEqual(requests, [list, detail]);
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

test("invalid desktop commands leave the catalog unchanged", async () => {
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
  const { client, requests, db } = session(t, (route) => route.fulfill(html(body)));
  db.setPreferences(preferences);
  await using app = await desktop(db, client);
  const { page, button } = app;
  await button("采集房源").click();
  await page.getByText("链家 · 上海").waitFor();
  await page.getByText("上海 · 整租 · 2 居室").waitFor();
  await page.getByText(/中心站.*优先级 1.*换乘 ≤ 0 次/).waitFor();
  await page.getByText(/喜欢安静的小区/).waitFor();
  await page
    .getByRole("region", { name: "链家" })
    .getByRole("button", { name: "打开列表" })
    .click();
  await page.getByText("列表已打开").waitFor();
  await button("保存当前房源").click();
  await page.getByText("已保存或更新 1 套房源").waitFor();
  assert.equal(db.search(preferences.filters).items[0]?.title, "整租·晴园 两室一厅");
  await page.getByRole("checkbox", { name: /仅保存符合条件/ }).uncheck();
  await button("保存当前房源").click();
  await page.getByText("已保存或更新 3 套房源").waitFor();
  assert.deepEqual(db.getPreferences(), preferences);
  assert.deepEqual(requests, ["https://sh.lianjia.com/zufang/"]);
});

test("preference edits survive validation and detect concurrent changes", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-edit-"));
  const path = join(dir.path, "rentals.sqlite3");
  using db = new Catalog(path);
  using other = new Catalog(path);
  await using app = await desktop(db);
  const { button, page } = app;
  const dialog = page.getByRole("dialog");
  const field = (name: string) => dialog.getByLabel(name, { exact: true });
  const notes = dialog.getByRole("textbox", { name: "备注" });
  await button("找房偏好").click();
  await field("城市").fill(" 上海 ");
  await dialog.getByRole("combobox", { name: "出租方式" }).selectOption("整租");
  await field("居室数").fill("2");
  await field("月租下限（元）").fill("2000");
  await field("月租上限（元）").fill("1000");
  await field("关键词").fill("花园");
  await button("添加目的地").click();
  await field("目的地").fill("临时站");
  await button("添加目的地").click();
  await field("目的地").last().fill("中央站");
  await field("换乘上限").last().fill("0");
  await field("分钟上限").last().fill("30");
  await field("优先级").last().fill("1");
  await button("移除目的地").first().click();
  await notes.fill("安静");
  await button("保存偏好").click();
  await page.getByText(/月租下限不能高于上限/).waitFor();
  assert.equal(other.getPreferences(), null);
  await field("月租上限（元）").fill("4800");
  await button("保存偏好").click();
  await dialog.waitFor({ state: "detached" });
  const saved = {
    filters: {
      city: "上海",
      minRent: 2000,
      maxRent: 4800,
      bedrooms: 2,
      rentalType: "整租",
      keyword: "花园",
    },
    publicTransit: [{ destination: "中央站", maxMinutes: 30, maxTransfers: 0, priority: 1 }],
    notes: "安静",
  } satisfies Preferences;
  assert.deepEqual(other.getPreferences(), saved);
  await button("找房偏好").click();
  assert.equal(await dialog.getByRole("combobox", { name: "出租方式" }).inputValue(), "整租");
  assert.equal(await notes.inputValue(), "安静");
  assert.equal(await field("换乘上限").inputValue(), "0");
  other.setPreferences({ ...saved, notes: "更新" });
  await button("保存偏好").click();
  await page.getByText(/其他窗口已修改偏好/).waitFor();
  assert.equal(other.getPreferences()?.notes, "更新");
  await button("关闭").click();
  await button("找房偏好").click();
  assert.equal(await notes.inputValue(), "更新");
  await button("清空偏好").click();
  assert.ok(other.getPreferences());
  await button("确认清空全部偏好").click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(other.getPreferences(), null);
});

test("capture updates login controls on focus", async (t) => {
  const { db, client, requests, pageAt } = session(t, (route) =>
    route.fulfill(
      html(
        route.request().url().includes("lianjia.com")
          ? `
      <div class="typeShowUser"><span class="btn-login" onclick="document.querySelector('dialog').showModal()">登录</span></div>
      <dialog><span>扫码登录</span></dialog>`
          : "<header><button>退出登录</button></header>",
      ),
    ),
  );
  const saved = { filters: { city: "北京" } };
  db.setPreferences(saved);
  db.save([listing]);
  await using app = await desktop(db, client);
  const { button, page } = app;
  await button("采集房源").click();
  const site = (name: string) => page.getByRole("region", { name });
  await site("链家").waitFor();
  assert.equal(await page.getByRole("button", { name: /登录/ }).count(), 0);
  assert.ok(await button("保存当前房源").isDisabled());
  assert.deepEqual(requests, []);
  await site("我爱我家").getByText("打开列表").click();
  await site("我爱我家")
    .getByText(/已登录/)
    .waitFor();
  await site("链家").getByText("打开列表").click();
  await button("登录链家").waitFor();
  assert.equal(await button("登录我爱我家").count(), 0);
  await button("登录链家").click();
  await page.getByText(/已打开登录弹窗/).waitFor();
  await button("回到原站").waitFor();
  assert.equal(await button("登录链家").count(), 0);
  await pageAt(1).setContent("<header><a>退出登录</a></header>");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await site("链家")
    .getByText(/已登录/)
    .waitFor();
  assert.equal(await page.getByRole("button", { name: /登录/ }).count(), 0);
  await site("链家").getByText("查看列表").click();
  assert.deepEqual(requests, [
    "https://bj.5i5j.com/smart/zufang/",
    "https://bj.lianjia.com/zufang/",
  ]);
  await button("结束浏览").click();
  await page.getByText(/保留本机登录资料/).waitFor();
  await button("浏览器资料").click();
  await button("确认清除全部登录资料").click();
  await page.getByText(/已清除本机登录资料/).waitFor();
  assert.deepEqual(db.getPreferences(), saved);
});

test("a stale list link alone cannot trigger a second login", async (t) => {
  const { client, db, newPage, requests } = session(t, (route) =>
    route.fulfill(html('<a id="login-nav">登录</a>')),
  );
  db.setPreferences({ filters: { city: "北京" } });
  await using app = await desktop(db, client);
  const { button, page } = app;
  await button("采集房源").click();
  const site = page.getByRole("region", { name: "我爱我家" });
  await site.getByText("打开列表").click();
  await button("登录我爱我家").waitFor();
  const home = await newPage();
  await home.goto("https://bj.5i5j.com/");
  for (const content of ["<header>首页</header>", "<header><button>退出登录</button></header>"]) {
    await home.setContent(content);
    await button("关闭").click();
    await button("采集房源").click();
    await site.getByText("列表已打开", { exact: true }).waitFor();
    assert.equal(await button("登录我爱我家").count(), 0);
  }
  assert.deepEqual(requests, ["https://bj.5i5j.com/smart/zufang/", "https://bj.5i5j.com/"]);
});

test("capture becomes available when another session releases the browser", async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-external-"));
  using db = new Catalog(":memory:");
  const profile = browserProfile(dir.path, true);
  await using app = await desktop(db, new RentalBrowser(() => db, profile));
  const { button, page } = app;
  {
    await using other = await profile.launch();
    await button("采集房源").click();
    await page.getByText("平台浏览器已在其他窗口打开").waitFor();
    assert.equal(await button("打开列表").count(), 0);
    assert.equal(await button("结束浏览").count(), 0);
    assert.equal(await button("保存当前房源").count(), 0);
    assert.equal(other.pages().length, 1);
  }
  await button("刷新状态").click();
  await button("浏览器资料").waitFor();
  assert.equal(await button("打开列表").count(), 2);
  assert.equal(await page.getByText(/已登录/).count(), 0);
});

test("a saved collection opens its report and a later analysis can be read and acted on", async (t) => {
  const card =
    '<div class="listCon"><h3 class="listTit"><a href="/zufang/500.html">整租·星园</a></h3><div class="jia"><p class="redC">3500元/月</p></div></div>';
  const { client, requests, db } = session(t, (route) => route.fulfill(html(card + card)));
  db.save([listing]);
  await client.open("https://hz.5i5j.com/zufang/");
  await using app = await desktop(db, client);
  const { page, button } = app;
  await button("找房报告").click();
  await page.getByText("还没有找房报告").waitFor();
  await button("全部房源").click();
  await button("采集房源").click();
  await button("保存当前房源").click();
  await button("查看本次报告").click();
  await page.getByText("重复 1", { exact: true }).waitFor();
  await page.getByText(/新增 1 套/).waitFor();
  const id = db.reports().report!.id;
  const item = db.search({ reportId: id }).items[0]!;
  const title = "中心站沿线";
  const analysisId = db.publish({
    title,
    summary: "先看星园",
    caveat: "随时看房，入住时间待核实",
    candidates: [
      { url: item.url, reason: "通勤便利", caution: "<b>核实租期</b>" },
      { url: listing.url, reason: "预算更低", caution: "楼层未知" },
    ],
  });
  await button("刷新报告").click();
  const history = page.getByRole("complementary", { name: "报告列表" });
  const entry = history.getByRole("button", { name: new RegExp(title) });
  await entry.waitFor();
  assert.equal(db.reports().history[1]?.kind, "capture");
  assert.equal(await page.locator('.report-entry[aria-current="true"]').count(), 1);
  await page.getByText("重复 1", { exact: true }).waitFor();
  await button("采集记录").click();
  await entry.waitFor({ state: "hidden" });
  await button("找房分析").click();
  await entry.click();
  await page.getByRole("heading", { name: title }).waitFor();
  assert.equal(await entry.getAttribute("aria-current"), "true");
  assert.equal(await page.locator(".report-number").innerText(), "#" + analysisId);
  await page.getByText("<b>核实租期</b>").waitFor();
  assert.equal(await page.locator(".caution b").count(), 0);
  await button("按月租从低到高").click();
  await page.locator(".property").first().getByText(listing.title).waitFor();
  await button("恢复推荐顺序").click();
  await page.locator(".property").first().getByText(item.title).waitFor();
  await button("收藏").first().click();
  await button("取消收藏").waitFor();
  assert.equal(db.search({ starred: true }).items[0]?.url, item.url);
  await button(item.title).click();
  await button("复制原始链接").waitFor();
  assert.ok(await button("上一套").isDisabled());
  await button("移出房源库").click();
  await button("下一套").click();
  await page.getByRole("dialog").getByText(listing.title).waitFor();
  assert.ok(await button("下一套").isDisabled());
  assert.equal(await button("确认删除房源和租金记录").count(), 0);
  await button("关闭").click();
  await page.waitForFunction(
    (expected) => document.activeElement?.textContent?.trim() === expected,
    listing.title,
  );
  await page.setViewportSize({ width: 375, height: 770 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
  );
  await button("删除报告").click();
  await button("确认删除报告").click();
  await page.getByText(/新增 1 套/).waitFor();
  assert.equal(db.search().metrics.total, 2);
  assert.equal(db.reports().history.length, 1);
  assert.deepEqual(requests, ["https://hz.5i5j.com/zufang/"]);
});

test("opening a report source reuses the signed-in session and preserves the report", async (t) => {
  const {
    db,
    profile,
    client: owner,
    pageAt,
    requests,
  } = session(t, (route) => route.fulfill(html("合成房源")));
  const second = {
    ...listing,
    url: "https://hz.5i5j.com/zufang/550.html",
    platform: "5i5j",
    title: "整租 · 临平",
  };
  db.save([listing, second]);
  db.publish({
    title: "两套整租",
    summary: "先看西湖",
    caveat: "挂牌月租",
    candidates: [listing, second].map(({ url }) => ({ url, reason: "近地铁" })),
  });
  await owner.open("https://hz.5i5j.com/zufang/");
  const context = pageAt().context();
  await context.addCookies([{ url: listing.url, name: "session", value: "synthetic" }]);
  const reader = new RentalBrowser(() => db, profile);
  await using app = await desktop(db, reader);
  const { page, button } = app;
  await button("找房报告").click();
  const search = page.getByLabel("搜索报告内房源");
  await search.fill("近地铁");
  await button("按月租从低到高").click();
  const link = page.getByRole("link", { name: /链家原页.*西湖/ });
  assert.equal(await link.getAttribute("href"), listing.url);
  await link.press("Enter");
  await page.locator("a.source-link[aria-busy]").waitFor({ state: "detached" });
  assert.equal(context.pages().length, 2);
  const target = context.pages()[1]!;
  assert.equal(target.url(), listing.url);
  assert.match(await target.evaluate(() => document.cookie), /session=synthetic/);
  assert.equal(await search.inputValue(), "近地铁");
  await button("恢复推荐顺序").waitFor();
  await button(listing.title).click();
  await page
    .getByRole("dialog")
    .getByRole("link", { name: /链家原页/ })
    .click();
  await page.locator("a.source-link[aria-busy]").waitFor({ state: "detached" });
  await button("关闭").click();
  assert.equal((await reader.status()).mode, "external");
  await page.setViewportSize({ width: 320, height: 740 });
  db.pause("5i5j", Date.now() + 60_000);
  await page.getByRole("link", { name: /我爱我家原页/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("alert")
    .filter({ hasText: /平台限流/ })
    .waitFor();
  await button("复制原始链接").waitFor();
  await button("关闭").click();
  await button("全部房源").click();
  await page.getByRole("link", { name: /链家原页/ }).click();
  await page.locator("a.source-link[aria-busy]").waitFor({ state: "detached" });
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.deepEqual(requests, ["https://hz.5i5j.com/zufang/", listing.url]);
  assert.equal(db.reports().history.length, 1);
  assert.equal(db.history(listing.url).length, 1);
});

test("one report opens directly, follows updates and keeps earlier evidence accessible", async () => {
  using db = new Catalog(":memory:");
  const extra = { ...listing, url: listing.url + "2", title: "另一套" };
  db.save([listing, extra]);
  const brief = {
    title: "第一轮",
    summary: "筛选中",
    caveat: "挂牌条件",
    candidates: [{ url: listing.url, reason: "小两居" }],
  };
  db.publish(brief);
  const detail = db.publish({
    ...brief,
    title: "核对记录",
    candidates: [...brief.candidates, { url: extra.url, reason: "起租晚" }],
  });
  const main = db.publish({
    ...brief,
    title: "约看建议",
    summary: "优先第一套，其余见报告 #" + detail + "。",
  });
  await using app = await desktop(db);
  const { button, page } = app;
  await button("找房报告").click();
  const heading = page.locator(".findings h2");
  await page.getByRole("heading", { name: "约看建议" }).waitFor();
  assert.ok(await page.getByRole("complementary", { name: "报告列表" }).isHidden());
  assert.equal(await page.locator(".report-entry").count(), 1);
  await button("2 套房源明细").click();
  await page.getByRole("heading", { name: "核对记录" }).waitFor();
  await page.setViewportSize({ width: 320, height: 760 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  db.publish({ ...brief, title: "补充费用" });
  await button("刷新报告").click();
  await button("历史版本").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("补充费用").waitFor();
  assert.equal(await dialog.locator(".report-entry").count(), 4);
  assert.equal(await heading.innerText(), "核对记录");
  await dialog.getByText("第一轮").click();
  await page.getByRole("heading", { name: "第一轮" }).waitFor();
  await button("回到最新版").click();
  await page.getByRole("heading", { name: "补充费用" }).waitFor();
  const last = db.publish({ ...brief, title: "再核对" });
  await button("刷新报告").click();
  await page.getByRole("heading", { name: "再核对" }).waitFor();
  await button("报告列表").click();
  const search = page.getByLabel("搜索报告", { exact: true });
  await search.fill("#" + main);
  await page.getByText("约看建议", { exact: true }).click();
  await button("删除此版本").click();
  await button("确认删除此版本").click();
  await page.getByRole("heading", { name: "再核对" }).waitFor();
  assert.equal(db.reports().history[0]?.versions.length, 3);
  db.deleteReport(last);
  await button("刷新报告").click();
  await page.getByRole("heading", { name: "该版本已移除" }).waitFor();
  await button("打开最新报告").click();
  await page.getByRole("heading", { name: "补充费用" }).waitFor();
});

test("report notes appear once at the scope they apply to", async () => {
  using db = new Catalog(":memory:");
  const rows = [3300, 3500, 3400, 3600].map((monthlyRent, i) => ({
    ...listing,
    title: "测试公寓 " + (i + 1) + " 幢",
    url: listing.url + i,
    monthlyRent,
  }));
  db.save(rows);
  const brief = {
    title: "入住方案",
    summary: "先看一幢",
    caveat: "挂牌条件尚未实测",
    candidates: rows.map(({ url }, i) => ({
      url,
      reason: i + 1 + " 层无电梯",
      caution: "确认交房日期",
    })),
  };
  db.publish(brief);
  db.publish({
    ...brief,
    target: "new",
    title: "租期对比",
    candidates: [
      brief.candidates[0]!,
      brief.candidates[1]!,
      { url: rows[2]!.url, reason: "按月付租" },
      { url: rows[3]!.url, reason: "租期半年", caution: "长租先问能否续签" },
    ],
  });
  await using app = await desktop(db);
  const { button, page } = app;
  await button("找房报告").click();
  const body = page.locator(".report-body");
  await body.getByText("长租先问能否续签").waitFor();
  assert.equal(await body.locator(".caution").count(), 1);
  assert.equal(await body.locator(".basis").innerText(), brief.caveat);
  const note = body.locator(".group-note");
  assert.match(await note.innerText(), /以下 2 套.*确认交房日期/);
  await button("按月租从低到高").click();
  await note.waitFor({ state: "detached" });
  assert.equal(await body.getByText("确认交房日期", { exact: true }).count(), 2);
  const search = page.getByLabel("搜索报告内房源");
  await search.fill("确认交房");
  await note.waitFor();
  assert.equal(await body.locator(".compare-row").count(), 2);
  await search.fill(rows[0]!.title);
  await body.locator(".caution").waitFor();
  assert.equal(await body.locator(".caution").innerText(), "确认交房日期");
  await button("下一份报告").click();
  await body.locator(".basis").filter({ hasText: "确认交房日期" }).waitFor();
  assert.equal(await body.getByText(/确认交房日期/).count(), 1);
  assert.equal(await body.locator(".caution, .group-note, .updated").count(), 0);
});

test("reading a long report preserves its place through navigation, updates and search", async () => {
  using db = new Catalog(":memory:");
  const rows = Array.from({ length: 45 }, (_, i) => ({
    ...listing,
    title: "整租 · 测试小区 " + (i + 1) + " 幢",
    url: listing.url + i,
    monthlyRent: 6000 - i,
  }));
  db.save(rows);
  const archive = db.publish({
    title: "同名报告",
    summary: "全部记录",
    caveat: "先确认交房时间",
    candidates: rows.map((row, i) => ({
      url: row.url,
      reason: "采光和面积",
      caution: i === 44 ? "核实车位" : "询问租期",
    })),
  });
  const brief = {
    target: "new" as const,
    title: "同名报告",
    summary: "完整对比见报告 #" + archive + "。报告 #999 已删除。",
    caveat: "先确认交房时间",
    candidates: [],
  };
  db.publish(brief);
  await using app = await desktop(db);
  const { button, page } = app;
  await button("找房报告").click();
  await button("报告 #" + archive).click();
  await page.getByText("全部记录", { exact: true }).waitFor();
  assert.match(await page.locator(".group-note").innerText(), /以下 44 套.*询问租期/);
  const search = page.getByLabel("搜索报告内房源");
  await search.fill("核实车位");
  await button(rows[44]!.title).waitFor();
  assert.equal(await page.locator(".compare-row").count(), 1);
  await search.fill("采光");
  await button("按月租从低到高").click();
  await button(rows[25]!.title).click();
  await button("下一套").click();
  await page.getByRole("dialog").getByText(rows[24]!.title).waitFor();
  await page.keyboard.press("Escape");
  await button(rows[24]!.title).waitFor();
  assert.equal(await page.locator(".compare-row").count(), 40);
  await page.getByRole("button", { name: /显示更多房源/ }).click();
  const body = page.locator(".report-body");
  assert.equal(await body.getByText(/询问租期/).count(), 1);
  assert.equal(
    await body.locator(".compare-row").first().locator(".caution").innerText(),
    "核实车位",
  );
  await body.evaluate((el) => {
    el.scrollTop = 1100;
  });
  await page.waitForFunction(() => document.querySelector(".report-body")?.scrollTop === 1100);
  await button("上一份报告").click();
  await button("报告 #" + archive).waitFor();
  assert.equal(await button("报告 #999").count(), 0);
  assert.equal(await body.evaluate((el) => el.scrollTop), 0);
  await button("下一份报告").click();
  await button("恢复推荐顺序").waitFor();
  assert.equal(await search.inputValue(), "采光");
  assert.equal(await page.locator(".compare-row").count(), rows.length);
  await page.waitForFunction(() => document.querySelector(".report-body")?.scrollTop === 1100);
  await button("收起报告列表").click();
  await page.getByLabel("搜索报告", { exact: true }).waitFor({ state: "hidden" });
  await button("展开报告列表").click();
  await button("全部房源").click();
  await button("找房报告").click();
  await page.getByText("全部记录", { exact: true }).waitFor();
  await button("回到报告开头").click();
  await page.waitForFunction(() => document.querySelector(".report-body")?.scrollTop === 0);
  db.publish({ ...brief, title: "后来写入的分析" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByText("后来写入的分析").waitFor();
  await page.getByText("全部记录", { exact: true }).waitFor();
  assert.equal(await search.inputValue(), "采光");
  const filter = page.getByLabel("搜索报告", { exact: true });
  await filter.fill("找不到的关键词");
  await button("清空筛选").click();
  await filter.fill("#" + archive);
  assert.equal(await page.locator(".report-entry").count(), 1);
  await button("删除报告").click();
  await button("确认删除报告").click();
  await page.getByRole("heading", { name: "后来写入的分析" }).waitFor();
  assert.equal(await button("报告 #" + archive).count(), 0);
  assert.equal(db.search().metrics.total, rows.length);
});

test("a compact window opens the directory first and returns to its selected report", async () => {
  using db = new Catalog(":memory:");
  const title = "居住条件与地铁换乘方案".repeat(4);
  for (let i = 1; i <= 10; i++)
    db.publish({
      target: "new",
      title: title + i,
      summary: "小区" + i,
      caveat: "待确认",
      candidates: [],
    });
  await using app = await desktop(db);
  const { button, page } = app;
  await page.setViewportSize({ width: 375, height: 760 });
  await button("找房报告").click();
  const search = page.getByLabel("搜索报告", { exact: true });
  await search.fill("地铁");
  const last = page.locator(".report-entry").last();
  await last.click();
  await page.getByRole("heading", { name: title + 1, exact: true }).waitFor();
  assert.ok(await search.isHidden());
  await button("上一份报告").click();
  await page.getByText("小区2", { exact: true }).waitFor();
  await button("报告列表").click();
  await search.waitFor();
  assert.equal(await search.inputValue(), "地铁");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-current") === "true");
  assert.ok(await page.locator(".report-entries").evaluate((el) => el.scrollTop > 0));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
});

test("share selected matches across pages and preview a file before importing it", async () => {
  using source = new Catalog(":memory:");
  const rows = Array.from({ length: 21 }, (_, i) => ({
    ...listing,
    title: `西湖 ${i + 1} 号`,
    url: `https://hz.lianjia.com/zufang/HZ${100 + i}.html`,
  }));
  source.save([{ ...rows[0]!, monthlyRent: 3500 }], 100);
  source.save(
    [...rows, { ...listing, title: "其他", url: "https://hz.lianjia.com/zufang/HZ888.html" }],
    12345,
  );
  source.star(rows[0]!.url, true);
  source.setPreferences({ filters: {}, notes: "私人备注" });
  await using sender = await desktop(source);
  const { page, button } = sender;
  await page.getByLabel("搜索房源").fill("西湖");
  await button("下一页").click();
  await page.getByText("西湖 21 号").waitFor();
  await button("导出房源").click();
  await page.getByText("已选 0 / 21 套").waitFor();
  assert.ok(await button("保存 JSON").isDisabled());
  await button("全选").click();
  await button("取消全选").click();
  await page.getByRole("checkbox", { name: /西湖 1 号/ }).check();
  await page.getByRole("checkbox", { name: /西湖 21 号/ }).check();
  await page.getByText("已选 2 / 21 套").waitFor();

  await page.evaluate(
    () => {
      Object.assign(window, {
        showSaveFilePicker: async () =>
          (await navigator.storage.getDirectory()).getFileHandle("share.json", { create: true }),
      });
      Object.assign(navigator.clipboard, {
        writeText: async (text: string) => {
          document.body.dataset.copied = text;
        },
      });
    },
    undefined,
    { isolatedContext: false },
  );
  await button("复制文字").click();
  await page.getByText(/已复制 2 套/).waitFor();
  const copied = await page.evaluate(() => document.body.dataset.copied);
  assert.ok(copied && copied.includes(rows[0]!.url) && copied.includes(rows[20]!.url));
  assert.doesNotMatch(copied, /私人备注|西湖 2 号/);
  await button("保存 JSON").click();
  await page.getByRole("status").filter({ hasText: "share.json" }).waitFor();
  const text = await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    const handle = await dir.getFileHandle("share.json");
    return (await handle.getFile()).text();
  });
  assert.deepEqual(JSON.parse(text), {
    format: "rent-sift",
    version: 1,
    listings: [rows[0], rows[20]].map((item) => ({ ...item, lastSeen: 12345 })),
  });

  using target = new Catalog(":memory:");
  await using receiver = await desktop(target);
  await receiver.button("导入房源").click();
  const file = { name: "share.json", mimeType: "application/json", buffer: Buffer.from(text) };
  const input = receiver.page.getByLabel("房源文件");
  await input.setInputFiles({ ...file, buffer: Buffer.from("bad") });
  await receiver.page
    .getByRole("alert")
    .getByText(/无法读取 JSON/)
    .waitFor();
  await input.setInputFiles(file);
  await receiver.page.getByText("预计新增 2 套，跳过 0 条重复记录").waitFor();
  assert.equal(target.search().metrics.total, 0);
  await receiver.button("确认导入").click();
  await receiver.page.getByText(/已导入 2 套/).waitFor();
  await receiver.button("查看全部房源").click();
  await receiver.button("西湖 21 号").waitFor();
  await receiver.button("导入房源").click();
  await input.setInputFiles(file);
  await receiver.page.getByText("预计新增 0 套，跳过 2 条重复记录").waitFor();
  assert.ok(await receiver.button("确认导入").isDisabled());
});

test("decision rows compare full costs, filter direct routes and preserve the source", async () => {
  using db = new Catalog(":memory:");
  const second = {
    ...listing,
    title: "整租·湖边·2室",
    platform: "5i5j" as const,
    url: "https://hz.5i5j.com/zufang/555.html",
    monthlyRent: 2800,
  };
  db.save([{ ...listing, monthlyRent: 3000 }, second]);
  db.publish({
    title: "通勤备选",
    summary: "先约西湖",
    caveat: "按季付",
    candidates: [
      {
        url: listing.url,
        reason: "少走路",
        caution: "电梯待核",
        terms: {
          monthlyFee: 0,
          brokerFee: 3000,
          deposit: 3000,
          paymentMonths: 3,
          station: "测试站",
          destination: "中心站",
          rideMinutes: 18,
          meters: 320,
          transfers: 0,
          shortlist: true,
        },
      },
      {
        url: second.url,
        reason: "采光好",
        terms: {
          monthlyFee: 300,
          brokerFee: 0,
          station: "东站",
          destination: "广场站",
          transfers: 1,
        },
      },
    ],
  });
  await using app = await desktop(db);
  const { page, button } = app;
  await button("找房报告").click();
  const rows = page.locator(".decision");
  await rows.first().waitFor();
  assert.match(await rows.first().innerText(), /15,000/);
  assert.match(await rows.first().innerText(), /测试站 → 中心站/);
  assert.match(await rows.first().innerText(), /直达 · 乘车约 18 分钟/);
  assert.match(await rows.first().innerText(), /挂牌站距 320 米/);
  const query = page.getByLabel("搜索报告内房源");
  await query.fill("广场站");
  await rows.first().getByText("广场站", { exact: true }).waitFor();
  assert.equal(await rows.count(), 1);
  assert.match(await rows.first().innerText(), /换乘 1 次/);
  assert.doesNotMatch(await rows.first().innerText(), /乘车约/);
  await query.clear();
  const sort = page.getByLabel("对比排序");
  await sort.selectOption("rent");
  await rows.first().locator(".due b").getByText("¥2,800").waitFor();
  assert.match(await rows.first().innerText(), /我爱我家/);
  assert.match(await rows.first().innerText(), /月支出 ¥3,100/);
  await sort.selectOption("monthly");
  await rows.first().getByText("测试站", { exact: true }).waitFor();
  await page.getByLabel("筛选候选").selectOption({ label: "我爱我家 · 1" });
  await rows.first().getByText("湖边", { exact: true }).waitFor();
  assert.equal(await rows.count(), 1);
  await page.getByLabel("筛选候选").selectOption("all");
  await sort.selectOption("annual");
  await rows.first().getByText("湖边", { exact: true }).waitFor();
  assert.match(await rows.first().innerText(), /37,200/);
  assert.match(await rows.first().innerText(), /未知/);
  await page.getByLabel("筛选候选").selectOption("direct");
  await rows.first().getByText("测试站", { exact: true }).waitFor();
  assert.equal(await rows.count(), 1);
  const open = rows.first().locator(".open-choice");
  const dialog = page.getByRole("dialog", { name: "房源详情" });
  assert.equal(await rows.first().locator("a.source-link").getAttribute("href"), listing.url);
  const before = await rows.first().boundingBox();
  await open.click();
  await dialog.getByText("报告费用明细").waitFor();
  assert.match(await dialog.innerText(), /少走路/);
  assert.match(await dialog.innerText(), /测试站 → 中心站/);
  assert.match(await dialog.innerText(), /不含步行和等车/);
  assert.match(await dialog.innerText(), /电梯待核/);
  assert.equal(await dialog.getByText("租金记录", { exact: true }).count(), 1);
  assert.equal(await dialog.getByRole("link").getAttribute("href"), listing.url);
  assert.equal(await button("复制问询").count(), 0);
  assert.equal(await button("下一套").count(), 0);
  assert.deepEqual(await rows.first().boundingBox(), before);
  await page.keyboard.press("Escape");
  await page.locator(".open-choice:focus").waitFor();
  assert.deepEqual(await rows.first().boundingBox(), before);
  await page.getByLabel("筛选候选").selectOption("all");
  await rows.first().getByText("湖边", { exact: true }).waitFor();
  await open.click();
  await dialog.getByText("采光好").waitFor();
  await button("下一套").click();
  await dialog.getByText("少走路").waitFor();
  assert.equal(await dialog.getByText("采光好").count(), 0);
  assert.equal(await rows.nth(1).getAttribute("aria-current"), "true");
  await page.mouse.click(10, 100);
  await rows.nth(1).locator(".open-choice:focus").waitFor();
  await page.setViewportSize({ width: 375, height: 760 });
  assert.equal(
    await page.locator(".report-body").evaluate((el) => el.scrollWidth <= el.clientWidth),
    true,
  );
  await open.click();
  await dialog.getByText("采光好").waitFor();
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
});

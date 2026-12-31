import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Catalog } from "@rent-sift/catalog";
import type { Preferences } from "@rent-sift/rentals";
import { test, vi } from "vitest";

import { RentalBrowser } from "../src/browser.ts";
import { browserProfile } from "../src/profile.ts";
import { desktop, listing } from "./desktop.ts";
import { html, session } from "./session.ts";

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
  db.setPreferences(preferences, null);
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
  other.setPreferences({ ...saved, notes: "更新" }, saved);
  const save = vi.spyOn(db, "setPreferences");
  await button("保存偏好").click();
  await page.getByText(/其他窗口已修改偏好/).waitFor();
  assert.equal(save.mock.calls.length, 1);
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
  db.setPreferences(saved, null);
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
  db.setPreferences({ filters: { city: "北京" } }, null);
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

test("share selected matches across pages and preview a file before importing it", async () => {
  using source = new Catalog(":memory:");
  const rows = Array.from({ length: 21 }, (_, i) => ({
    ...listing,
    title: `西湖 ${i + 1} 号`,
    url: `https://hz.lianjia.com/zufang/HZ${100 + i}.html`,
  }));
  const first = rows[0];
  const last = rows[20];
  assert.ok(first && last);
  source.save([{ ...first, monthlyRent: 3500 }], 100);
  source.save(
    [...rows, { ...listing, title: "其他", url: "https://hz.lianjia.com/zufang/HZ888.html" }],
    12345,
  );
  source.star(first.url, true);
  source.setPreferences({ filters: {}, notes: "私人备注" }, null);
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
  assert.ok(copied && copied.includes(first.url) && copied.includes(last.url));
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

test("confirming an expired pause without a tab never opens or saves a listing", async (t) => {
  const { client, requests, db } = session(t, (route) => route.fulfill(html("合成列表")));
  db.pause("lianjia", Date.now() - 1);
  await using app = await desktop(db, client);
  const { page, button } = app;
  await button("采集房源").click();
  const site = page.getByRole("region", { name: "链家" });
  const open = site.getByRole("button", { name: "打开列表" });
  await button("确认已处理").waitFor();
  assert.ok(await open.isDisabled());
  await button("确认已处理").click();
  await page.getByText(/已确认处理限流/).waitFor();
  await open.and(page.locator(":enabled")).waitFor();
  assert.equal(db.blockedUntil("lianjia"), 0);
  assert.equal(db.reports().history.length, 0);
  assert.deepEqual(requests, []);
});

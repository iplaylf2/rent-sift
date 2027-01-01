import assert from "node:assert/strict";

import { Catalog } from "@rent-sift/catalog";
import { test } from "vitest";

import { RentalBrowser } from "../src/browser.ts";
import { desktop, listing } from "./desktop.ts";
import { html, session } from "./session.ts";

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
  const { report } = db.reports();
  assert.ok(report);
  const { id } = report;
  const [item] = db.search({ reportId: id }).items;
  assert.ok(item);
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

test("removing the last match cannot leave a hidden report filter active", async () => {
  using db = new Catalog(":memory:");
  const second = {
    ...listing,
    url: "https://hz.lianjia.com/zufang/HZ102.html",
    title: "整租 · 临平",
  };
  const third = {
    ...listing,
    platform: "5i5j",
    url: "https://hz.5i5j.com/zufang/103.html",
    title: "整租 · 滨江",
  };
  const homes = [listing, second, third];
  db.save(homes);
  db.publish({
    title: "三套整租",
    summary: "先看西湖",
    caveat: "挂牌月租",
    candidates: homes.map(({ url }) => ({ url, reason: "近地铁", terms: { monthlyFee: 100 } })),
  });
  await using app = await desktop(db);
  const { page, button } = app;
  async function remove(title: string) {
    await button(title).click();
    await button("移出房源库").click();
    await button("确认删除房源和租金记录").click();
  }
  await button("找房报告").click();
  const filter = page.getByLabel("筛选候选");
  await filter.selectOption("platform:5i5j");
  await remove(third.title);
  await page.getByText(/1 套已移出/).waitFor();
  assert.equal(await filter.inputValue(), "all");
  await button(second.title).waitFor();

  const search = page.getByLabel("搜索报告内房源");
  await search.fill("西湖");
  await remove(listing.title);
  await page.getByText(/2 套已移出/).waitFor();
  assert.equal(db.reports().report?.items.length, 1);
  await button(second.title).waitFor();
  assert.equal(await search.count(), 0);
  await button("全部房源").click();
  await button("找房报告").click();
  await page.locator(".candidates").getByText(second.title).waitFor();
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
  const target = pageAt(1);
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
    title: `测试公寓 ${i + 1} 幢`,
    url: listing.url + i,
    monthlyRent,
  }));
  const [first, , third, fourth] = rows;
  assert.ok(first && third && fourth);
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
      ...brief.candidates.slice(0, 2),
      { url: third.url, reason: "按月付租" },
      { url: fourth.url, reason: "租期半年", caution: "长租先问能否续签" },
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
  await search.fill(first.title);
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
    title: `整租 · 测试小区 ${i + 1} 幢`,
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
  const [last, current, next] = [rows[44], rows[25], rows[24]];
  assert.ok(last && current && next);
  await search.fill("核实车位");
  await button(last.title).waitFor();
  assert.equal(await page.locator(".compare-row").count(), 1);
  await search.fill("采光");
  await button("按月租从低到高").click();
  await button(current.title).click();
  await button("下一套").click();
  await page.getByRole("dialog").getByText(next.title).waitFor();
  await page.keyboard.press("Escape");
  await button(next.title).waitFor();
  assert.equal(await page.locator(".compare-row").count(), 40);
  await page.getByRole("button", { name: /显示更多房源/ }).click();
  const body = page.locator(".report-body");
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
  assert.equal(await button("下一套").count(), 0);
  assert.deepEqual(await rows.first().boundingBox(), before);
  await page.keyboard.press("Escape");
  await page.locator(".open-choice:focus").waitFor();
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

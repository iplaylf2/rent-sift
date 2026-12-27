import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "patchright";
import { collectRentals } from "../src/browser.ts";

test("read multiple rental sites in Chromium and leave login pages to the user", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  async function open(url: string, body: string) {
    const page = await context.newPage();
    await page.route("**/*", (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body }),
    );
    await page.goto(url);
    return page;
  }
  const lianjia = `
    <div class="content__list--item--main">
      <p class="content__list--item--title"><a href="/zufang/BJ100.html">整租·花园</a></p>
      <p class="content__list--item--des">朝阳 / 50㎡ <span hidden>已删除</span></p>
      <span class="content__list--item-price"><em>3900</em> 元/月</span>
    </div>`;
  await open("https://bj.lianjia.com/zufang/", lianjia + lianjia);
  const login = await open("https://bj.5i5j.com/user/login/", "<input value='private'>");
  const initial = await collectRentals(context.pages(), {});
  assert.match(initial.pages[1]?.status ?? "", /登录/);
  assert.equal(initial.listings.length, 1);
  assert.equal(initial.listings[0]?.details, "朝阳 / 50㎡");

  const cards = `
    <div class="listCon">
      <h3 class="listTit"><a href="/zufang/200.html">整租·西苑</a></h3>
      <div class="listX">
        <p>两室一厅 · 55平米</p><p>近地铁</p>
        <div class="jia"><p class="redC"><strong>4200</strong>元/月</p></div>
      </div>
    </div>
    <li>
      <a href="/zufang/300.html"><span class="news">合租·东苑</span></a>
      <div class="detailsPriceFn"><span class="price">2500元/月</span></div>
    </li>`;
  await login.goto("https://bj.5i5j.com/zufang/");
  await login.setContent(cards);

  const results = await collectRentals(context.pages(), {});
  assert.deepEqual(
    results.listings.map(({ platform, monthlyRent }) => [platform, monthlyRent]),
    [
      ["lianjia", 3900],
      ["5i5j", 4200],
      ["5i5j", 2500],
    ],
  );
  const filtered = await collectRentals(context.pages(), { maxRent: 4000, keyword: "整租" });
  assert.deepEqual(
    filtered.listings.map(({ title }) => title),
    ["整租·花园"],
  );
});

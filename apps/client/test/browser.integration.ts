import assert from "node:assert/strict";

import { Catalog } from "@rent-sift/catalog";
import type { Platform } from "@rent-sift/platforms";
import { matches } from "@rent-sift/rentals";
import { chromium, type Route } from "patchright";
import { test, type TestContext } from "vitest";

import { RentalBrowser } from "../src/browser.ts";
import { inspect } from "../src/page.ts";

const lianjia = "https://bj.lianjia.com/zufang/";
const woaiwojia = "https://bj.5i5j.com/zufang/";
const card = `
  <div class="content__list--item--main">
    <p class="content__list--item--title"><a href="/zufang/BJ100.html">整租·花园</a></p>
    <p class="content__list--item--des">朝阳 / 50㎡ <span hidden>已删除</span></p>
    <span class="content__list--item-price"><em>3900</em> 元/月</span>
  </div>`;
const otherCards = `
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

async function session(t: TestContext, respond: (route: Route) => Promise<void>) {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const context = await browser.newContext();
  const requests: string[] = [];
  await context.route("**/*", (route) => {
    requests.push(route.request().url());
    return respond(route);
  });
  const db = new Catalog(":memory:");
  t.onTestFinished(() => db[Symbol.dispose]());
  const client = new RentalBrowser(
    () => db,
    async () => context,
  );
  return { client, requests, context, db };
}

const html = (body: string) => ({ contentType: "text/html; charset=utf-8", body });

test("a login redirect pauses the site and the user can return to the same tab", async (t) => {
  let loggedIn = false;
  const { client, context, requests, db } = await session(t, async (route) => {
    const url = route.request().url();
    if (url === lianjia) return route.fulfill(html(card + card));
    if (url === woaiwojia && !loggedIn) {
      return route.fulfill(html(`<script>location.replace('/user/login/')</script>`));
    }
    return route.fulfill(html(loggedIn ? otherCards : "<input value='private'>"));
  });
  await client.open(lianjia);
  await client.open(woaiwojia);
  const login = context.pages()[1];
  assert.ok(login);
  await login.waitForURL("**/user/login/");
  const initial = await client.collect({});
  assert.equal(initial.pages[1]?.state, "needs_human");
  assert.equal(initial.listings.length, 1);
  assert.equal(initial.listings[0]?.details, "朝阳 / 50㎡");
  assert.ok(!JSON.stringify(initial).includes("private"));
  assert.equal((await client.open(woaiwojia)).state, "needs_human");
  assert.equal(requests.length, 3);

  loggedIn = true;
  await login.goto(woaiwojia);
  const results = await client.collect({});
  assert.deepEqual(
    results.listings.map(({ platform, monthlyRent }) => [platform, monthlyRent]),
    [
      ["lianjia", 3900],
      ["5i5j", 4200],
      ["5i5j", 2500],
    ],
  );
  assert.equal(db.search().metrics.total, 0);
  const filtered = await client.collect({ maxRent: 4000, keyword: "整租" }, true);
  assert.equal(filtered.saved, 1);
  assert.deepEqual(
    db.search().items.map(({ title }) => title),
    ["整租·花园"],
  );
  assert.equal(requests.length, 4);
});

test("a visible challenge at the original URL blocks reads and new navigation", async (t) => {
  const { client, context, requests } = await session(t, (route) =>
    route.fulfill(html(`${card}<div role="dialog">请完成人机验证</div>`)),
  );
  assert.equal((await client.open(lianjia)).state, "needs_human");
  assert.deepEqual((await client.collect({})).listings, []);
  assert.equal((await client.open(`${lianjia}pg2/`)).state, "needs_human");
  const tab = context.pages()[0];
  assert.ok(tab);
  await tab.setContent(`${card}<input hidden type="password"><div hidden id="captcha"></div>`);
  assert.equal((await client.collect({})).listings.length, 1);
  assert.equal((await client.open(lianjia)).state, "ready");
  assert.deepEqual(requests, [lianjia]);
});

test("429 honors Retry-After across tabs and does not block unrelated sites", async (t) => {
  const { client, context, requests, db } = await session(t, (route) =>
    route.request().url() === lianjia
      ? route.fulfill({ status: 429, headers: { "Retry-After": "180" }, ...html(card) })
      : route.fulfill(html(otherCards)),
  );
  const limited = await client.open(lianjia);
  assert.equal(limited.state, "rate_limited");
  const otherSession = new RentalBrowser(
    () => db,
    async () => assert.fail("Unexpected browser launch"),
  );
  assert.equal((await otherSession.open(lianjia)).state, "rate_limited");
  assert.ok(limited.retryAfterSeconds && limited.retryAfterSeconds > 170);
  assert.deepEqual((await client.collect({})).listings, []);
  await context.pages()[0]?.close();
  assert.equal((await client.open("https://hz.lianjia.com/zufang/")).state, "rate_limited");
  assert.equal((await client.open(woaiwojia)).state, "ready");
  assert.deepEqual(requests, [lianjia, woaiwojia]);
});

test("concurrent, duplicate and rapid opens do not send extra requests", async (t) => {
  const { client, requests } = await session(t, (route) => route.fulfill(html(card)));
  const first = client.open(lianjia);
  assert.equal((await client.open(lianjia)).state, "busy");
  assert.equal((await first).state, "ready");
  assert.equal((await client.open(lianjia)).state, "ready");
  assert.equal((await client.open(`${lianjia}pg2/`)).state, "busy");
  assert.deepEqual(requests, [lianjia]);
});

test("a denied page cannot leak cards and a user navigation restores access", async (t) => {
  const { client, context, requests } = await session(t, (route) =>
    route.fulfill({ status: route.request().url() === lianjia ? 403 : 200, ...html(card) }),
  );
  assert.equal((await client.open(lianjia)).state, "needs_human");
  assert.deepEqual((await client.collect({})).listings, []);
  await context.pages()[0]?.goto(`${lianjia}pg2/`);
  assert.equal((await client.collect({})).listings.length, 1);
  assert.equal(requests.length, 2);
});

test("an in-page rate limit pauses collection even when old cards remain", async (t) => {
  const { client, context, requests } = await session(t, (route) =>
    route.request().url() === lianjia
      ? route.fulfill(html(card))
      : route.fulfill({ status: 429, body: "slow down" }),
  );
  await client.open(lianjia);
  const tab = context.pages()[0];
  assert.ok(tab);
  await tab.evaluate(async () => {
    await fetch("/list");
  });
  const result = await client.collect({});
  assert.equal(result.pages[0]?.state, "rate_limited");
  assert.deepEqual(result.listings, []);
  assert.deepEqual(requests, [lianjia, "https://bj.lianjia.com/list"]);
});

test("a login request opens a single visible entry and hands off without reading the list", async (t) => {
  const { client, context, requests } = await session(t, (route) =>
    route.fulfill(
      html(`<header><a href="#" onclick="document.querySelector('dialog').showModal();return false">登录</a>
      <a hidden>登录</a></header><dialog>扫码登录</dialog>${card}`),
    ),
  );
  assert.equal((await client.open(lianjia)).state, "ready");
  const tab = context.pages()[0]!;
  assert.equal(await tab.locator("dialog").isVisible(), false);
  const result = await client.open(lianjia, true);
  assert.equal(result.state, "needs_human");
  assert.match(result.message, /已点击/);
  assert.equal(await tab.locator("dialog").isVisible(), true);
  assert.deepEqual((await client.collect({})).listings, []);
  await tab.keyboard.press("Escape");
  await tab.locator("dialog").waitFor({ state: "hidden" });
  assert.equal((await client.collect({ rentalType: "整租" })).listings.length, 1);
  assert.deepEqual(requests, [lianjia]);
});

test("login never submits a form, follows an external link, or clicks through a challenge", async (t) => {
  const { client, context, requests } = await session(t, (route) =>
    route.fulfill(
      html('<form><button>登录</button></form><a href="https://elsewhere.invalid/">登录</a>'),
    ),
  );
  const result = await client.open(lianjia, true);
  assert.equal(result.state, "needs_human");
  assert.match(result.message, /手动登录/);
  const tab = context.pages()[0]!;
  await tab.setContent('<a href="/login/">登录</a><div role="dialog">人机验证</div>');
  assert.equal((await client.open(lianjia, true)).state, "needs_human");
  assert.deepEqual(requests, [lianjia]);
});

test("an independent adapter can provide structured facts without changing filtering or storage", async (t) => {
  const source: Platform = {
    id: "sample",
    name: "示例平台",
    example: "https://sample.invalid/homes/",
    host: /^sample\.invalid$/,
    listPath: /^\/homes\/$/,
    detailPath: /^\/units\/\d+$/,
    city: () => "示例城",
    listUrl: () => "https://sample.invalid/homes/",
    selectors: { card: "article", link: "a", price: "strong", details: "code" },
    readCard({ title, price, details }, city) {
      const [type, count] = details.split("/");
      return {
        city,
        title,
        details: "",
        monthlyRent: Number(price),
        rentalType: type === "whole" ? "整租" : null,
        bedrooms: Number(count),
      };
    },
  };
  const { context, db, requests } = await session(t, (route) =>
    route.fulfill(
      html(
        '<article><a href="/units/3?ref=example">Garden</a><strong>3700</strong><code>whole/3</code></article>' +
          '<article><a href="/units/4">Invalid</a><strong>3700</strong><code>whole/-1</code></article>',
      ),
    ),
  );
  const tab = await context.newPage();
  await tab.goto(source.example);
  const { listings } = await inspect(tab, source, "collect");
  assert.equal(listings.length, 1);
  const query = { city: "示例城", rentalType: "整租", bedrooms: 3 } as const;
  assert.ok(matches(listings[0]!, query));
  db.save(listings);
  const stored = db.search(query).items[0];
  assert.equal(stored?.url, "https://sample.invalid/units/3");
  assert.equal(stored?.bedrooms, 3);
  assert.equal(stored?.rentalType, "整租");
  assert.deepEqual(requests, [source.example]);
});

import assert from "node:assert/strict";

import type { Platform } from "@rent-sift/platforms";
import { matches } from "@rent-sift/rentals";
import { test } from "vitest";

import { RentalBrowser } from "../src/browser.ts";
import { inspect } from "../src/page.ts";
import { html, session } from "./session.ts";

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

test("a login redirect pauses the site and the user can return to the same tab", async (t) => {
  let loggedIn = false;
  const { client, context, requests, db } = await session(t, async (route) => {
    const url = route.request().url();
    if (url === lianjia) return route.fulfill(html(card.replace("3900", "4800") + card));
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
  assert.equal((await client.open(lianjia, true)).state, "needs_human");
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
  const otherSession = new RentalBrowser(() => db, {
    launch: async () => assert.fail("Unexpected browser launch"),
    status: () => "idle",
    clear: async () => {},
  });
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

const loginEntry = '<span class="typeShowUser"><span class="btn-login">登录</span>/注册</span>';

test("Lianjia waits for the header and opens the in-page dialog just once", async (t) => {
  const { client, context, requests } = await session(t, (route) =>
    route.fulfill(
      html(`
      <header></header><div hidden class="login-panel"><span>扫码登录</span><span>短信登录</span><span>密码登录</span></div>
      <script>
        setTimeout(() => {
          document.querySelector("header").innerHTML = '${loginEntry}';
          document.querySelector(".btn-login").onclick = () => {
            document.querySelector(".login-panel").toggleAttribute("hidden");
          };
        }, 80);
      </script>${card}`),
    ),
  );
  const result = await client.open(lianjia, true);
  assert.equal(result.state, "needs_human");
  assert.match(result.message, /已打开登录弹窗/);
  const page = context.pages()[0]!;
  assert.equal((await client.open(lianjia, true)).state, "needs_human");
  assert.equal(await page.getByText("短信登录").isVisible(), true);
  assert.deepEqual((await client.collect({})).listings, []);
  await page.locator(".login-panel").evaluate((node) => node.setAttribute("hidden", ""));
  assert.equal((await client.collect({})).listings.length, 1);
  assert.deepEqual(requests, [lianjia]);
});

test("login does not activate links, forms, ambiguous controls or challenges", async (t) => {
  const { client, context, requests } = await session(t, (route) => route.fulfill(html(card)));
  await client.open(lianjia);
  const tab = context.pages()[0]!;
  for (const body of [
    `<form>${loginEntry}</form>`,
    `<a href="https://elsewhere.invalid/">${loginEntry}</a>`,
    `${loginEntry}<div role="dialog">安全验证</div>`,
    loginEntry + loginEntry,
  ]) {
    await tab.setContent(`<div onclick="this.dataset.clicked = 'yes'">${body}</div>`);
    assert.equal((await client.open(lianjia, true)).state, "needs_human");
    assert.equal(await tab.locator("[data-clicked]").count(), 0);
  }
  assert.deepEqual(requests, [lianjia]);
});

test("5i5j reuses a login window opened separately without reading or reloading it", async (t) => {
  const login = "https://bj.5i5j.com/user/login/?preUrl=%2Fsmart%2Fzufang%2F";
  const { client, context, requests } = await session(t, (route) =>
    route.fulfill(html('<input type="password">' + otherCards)),
  );
  const page = await context.newPage();
  await page.goto(login);
  assert.equal((await client.open(woaiwojia, true)).state, "needs_human");
  assert.equal((await client.open(woaiwojia)).state, "needs_human");
  assert.deepEqual(requests, [login]);
  assert.equal(context.pages().length, 1);
  assert.equal(page.url(), login);
});

test("5i5j reveals a clipped login control on an existing city homepage", async (t) => {
  const home = "https://bj.5i5j.com/?source=example";
  const { client, context, requests } = await session(t, (route) =>
    route.fulfill(
      html(`
      <header style="width:1500px;text-align:right">
        <span id="home-login-btn" onclick="document.querySelector('dialog').showModal()">登录</span>
      </header>
      <dialog><div>扫码登录</div><div>短信登录</div></dialog>`),
    ),
  );
  const page = await context.newPage();
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(home);
  const result = await client.open(woaiwojia, true);
  assert.deepEqual(requests, [home]);
  assert.match(result.message, /已打开登录弹窗/);
  assert.ok(await page.locator("dialog").isVisible());
  assert.equal((await client.open(woaiwojia)).state, "needs_human");
  assert.equal(context.pages().length, 1);
});

test("an unreachable fixed header asks the user to widen the window without clicking", async (t) => {
  const { client, requests, context } = await session(t, (route) =>
    route.fulfill(
      html(`
      <span id="home-login-btn" style="position:fixed;left:120vw"
        onclick="this.dataset.clicked='yes'">登录</span>`),
    ),
  );
  const result = await client.open(woaiwojia, true);
  assert.equal(result.state, "needs_human");
  assert.match(result.message, /拉宽原窗口/);
  assert.equal(await context.pages()[0]!.locator("[data-clicked]").count(), 0);
  assert.deepEqual(requests, ["https://bj.5i5j.com/"]);
});

test("5i5j opens the city homepage dialog and never treats it as a rental list", async (t) => {
  const home = "https://bj.5i5j.com/";
  const url = "https://bj.5i5j.com/smart/zufang/?area=test";
  const { client, context, requests } = await session(t, (route) =>
    route.fulfill(
      html(`
      <span id="home-login-btn" onclick="document.querySelector('dialog').showModal()">登录</span>
      <dialog><div>扫码登录</div><div>短信登录</div><div>密码登录</div></dialog>
      ${otherCards}`),
    ),
  );
  const result = await client.open(url, true);
  assert.equal(result.state, "needs_human");
  assert.match(result.message, /已打开登录弹窗/);
  assert.equal((await client.open(url)).state, "needs_human");
  assert.equal((await client.open(url, true)).state, "needs_human");
  await assert.rejects(client.collect({}), /请先打开租房列表/);
  assert.deepEqual(requests, [home]);
  const page = context.pages()[0]!;
  await page.keyboard.press("Escape");
  await page.goto(url);
  assert.equal((await client.open(url)).state, "ready");
  assert.equal((await client.collect({})).listings.length, 2);
  assert.deepEqual(requests, [home, url]);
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
    login: { entry: "span.sign-in" },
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
  assert.deepEqual(requests, [source.example]);
});

test("local status follows each open site without navigating, clicking or returning private data", async (t) => {
  const { client, requests, context } = await session(t, (route) =>
    route.fulfill(
      html(
        route.request().url() === lianjia
          ? `<header><button>退出登录</button><span>个人资料</span></header>${card}`
          : `<a id="login-nav" href="/user/login/">登录</a>${otherCards}`,
      ),
    ),
  );
  assert.deepEqual(await client.status(), { mode: "idle", tabs: [] });
  await client.open(lianjia);
  await client.open(woaiwojia);
  const status = await client.status();
  assert.deepEqual(
    status.tabs.map((tab) => [tab.platform, tab.list, tab.account]),
    [
      ["lianjia", true, "signedIn"],
      ["5i5j", true, "signedOut"],
    ],
  );
  assert.doesNotMatch(JSON.stringify(status), /个人资料|花园|西苑|https:/);
  const page = context.pages()[0]!;
  await page.setContent(card);
  assert.equal((await client.status()).tabs[0]?.account, undefined);
  await page.setContent(`${loginEntry}<dialog open>安全验证</dialog>`);
  const prompt = (await client.status()).tabs[0]!;
  assert.equal(prompt.state, "needs_human");
  assert.equal(prompt.account, undefined);
  await client.focus(prompt.id);
  await page.close();
  await assert.rejects(client.focus(prompt.id), /已关闭/);
  assert.equal((await client.status()).tabs.length, 1);
  assert.deepEqual(requests, [lianjia, woaiwojia]);
});

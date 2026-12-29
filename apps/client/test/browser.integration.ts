import assert from "node:assert/strict";

import { test } from "vitest";

import { RentalBrowser } from "../src/browser.ts";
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
  const login = context.pages()[1]!;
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
  const blocked = await client.open(lianjia);
  assert.equal(blocked.state, "needs_human");
  assert.equal(blocked.verification, "visible");
  assert.deepEqual((await client.collect({})).listings, []);
  assert.equal((await client.open(lianjia, true)).state, "needs_human");
  assert.equal((await client.open(`${lianjia}pg2/`)).state, "needs_human");
  const tab = context.pages()[0]!;
  await tab.setContent(`${card}<input hidden type="password"><div hidden id="captcha"></div>`);
  assert.equal((await client.collect({})).listings.length, 1);
  assert.equal((await client.open(lianjia)).state, "ready");
  assert.deepEqual(requests, [lianjia]);
});

test("a title alone prompts a check without asserting a visible challenge", async (t) => {
  const { client, context, requests } = await session(t, (route) =>
    route.fulfill(html(`<title>CAPTCHA</title>${card}`)),
  );
  const result = await client.open(lianjia);
  assert.equal(result.verification, "title");
  assert.match(result.message, /标题.*未看到验证控件/);
  assert.deepEqual(client.verification().platforms, ["lianjia"]);
  const page = context.pages()[0]!;
  await page.setContent(card);
  assert.equal((await client.status()).tabs[0]?.state, "ready");
  assert.deepEqual(client.verification().platforms, []);
  await page.setContent('<dialog open>验证码登录<input type="password"></dialog>');
  const login = (await client.status()).tabs[0]!;
  assert.equal(login.state, "needs_human");
  assert.equal(login.verification, undefined);
  assert.match(login.message, /登录/);
  assert.deepEqual(requests, [lianjia]);
});

test("a platform redirect can show verification without becoming a list or exposing its URL", async (t) => {
  const redirect = "https://account.lianjia.com/check/?private=example";
  const { client, context, requests } = await session(t, (route) =>
    route.request().url() === lianjia
      ? route.fulfill(html(`<script>location.replace("${redirect}")</script>`))
      : route.fulfill({ status: 403, ...html("<h1>请完成安全校验</h1>") }),
  );
  await client.open(lianjia);
  await context.pages()[0]!.waitForURL(redirect);
  const state = await client.status();
  assert.equal(state.tabs[0]?.verification, "visible");
  assert.equal(state.tabs[0]?.list, false);
  assert.doesNotMatch(JSON.stringify(state), /private|example|https:/);
  assert.deepEqual((await client.collect({})).listings, []);
  assert.deepEqual(requests, [lianjia, redirect]);
  await context.pages()[0]!.close();
  assert.deepEqual(client.verification().platforms, []);
});

test("a manual listing jump only opens saved platform details and stops at verification", async (t) => {
  const { client, db, requests, context } = await session(t, (route) =>
    route.fulfill(html("<dialog open>安全验证</dialog>")),
  );
  const url = woaiwojia + "200.html";
  const item = {
    url,
    city: "北京",
    platform: "5i5j",
    title: "整租·西苑",
    details: "两居",
    monthlyRent: 3600,
    rentalType: null,
    bedrooms: 2,
  };
  const bad = [
    woaiwojia,
    url + "?tracking=yes",
    url + "#hash",
    lianjia + "BJ100.html",
    "https://unknown.invalid/zufang/200.html",
  ];
  db.save([item, ...bad.map((target) => ({ ...item, url: target }))]);
  for (const target of [...bad, woaiwojia + "500.html"]) {
    await assert.rejects(client.openListing(target), /有效的原站房源/);
  }
  assert.equal(context.pages().length, 0);
  await assert.rejects(client.openListing(url), /验证/);
  assert.deepEqual(client.verification().platforms, ["5i5j"]);
  await assert.rejects(client.openListing(url), /验证/);
  assert.equal(context.pages().length, 1);
  assert.deepEqual(requests, [url]);
  assert.equal(db.reports().history.length, 0);
  await assert.rejects(client.collect({}), /请先打开租房列表/);
});

test("a detail challenge pauses just that platform and details never count as lists", async (t) => {
  const detail = `${lianjia}BJ100.html`;
  const { client, context, requests } = await session(t, (route) => {
    const url = route.request().url();
    if (url === detail) return route.fulfill(html("<h1>请完成人机验证</h1>"));
    return route.fulfill(html(url === lianjia ? card : otherCards));
  });
  await client.open(lianjia);
  await client.open(woaiwojia);
  const page = await context.newPage();
  await page.goto(detail);
  const pending = (await client.status()).tabs.at(-1)!;
  assert.equal(pending.verification, "visible");
  assert.equal(pending.list, false);
  assert.equal((await client.open(lianjia)).state, "needs_human");
  const paused = await client.collect({});
  assert.deepEqual(
    paused.pages.map((p) => p.state),
    ["needs_human", "ready"],
  );
  assert.equal(paused.listings.length, 2);
  await page.setContent(card);
  assert.equal((await client.status()).tabs.at(-1)?.state, "ready");
  assert.equal((await client.collect({})).listings.length, 3);
  await assert.rejects(client.open(detail), /列表网址/);
  assert.deepEqual(requests, [lianjia, woaiwojia, detail]);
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
  await context.pages()[0]!.close();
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
  await context.pages()[0]!.goto(`${lianjia}pg2/`);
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
  const tab = context.pages()[0]!;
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

test("5i5j reuses a separately opened login page", async (t) => {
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

test("status reports visible account controls without navigation or private details", async (t) => {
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

test("one capture reads five loaded lists, records deduplication and never navigates", async (t) => {
  const { db, client, context, requests } = await session(t, (route) => {
    const page = Number(
      route
        .request()
        .url()
        .match(/pg(\d+)/)?.[1],
    );
    const rows = Array.from({ length: 30 }, (_, i) => {
      const id = i === 0 ? 0 : page * 30 + i;
      return `<div class="content__list--item--main">
        <p class="content__list--item--title"><a href="/zufang/S${id}.html">整租·晴园${id} 两室一厅</a></p>
        <p class="content__list--item-price">${i === 1 ? 4000 : 3000}元/月</p></div>`;
    }).join("");
    return route.fulfill(html(rows));
  });
  const urls = [1, 2, 3, 4, 5].map((page) => `https://hz.lianjia.com/zufang/pg${page}/`);
  await client.open(urls[0]!);
  for (const url of urls.slice(1)) await (await context.newPage()).goto(url);
  const filters = { maxRent: 3500 };
  const preview = await client.collect(filters);
  assert.equal(preview.reportId, null);
  assert.equal(db.reports().history.length, 0);
  const { listings, ...summary } = await client.collect(filters, true);
  assert.equal(summary.pages.length, 5);
  assert.equal(summary.duplicates, 4);
  assert.equal(summary.matched, 141);
  assert.equal(summary.saved, 141);
  assert.equal(summary.added, 141);
  assert.equal(listings.length, 141);
  assert(summary.reportId);
  assert(!JSON.stringify(summary).includes("晴园"));
  const repeat = await client.collect(filters, true);
  assert.equal(repeat.added, 0);
  assert.equal(repeat.saved, 141);
  assert.equal(db.search({ reportId: summary.reportId }).metrics.total, 141);
  assert.equal(db.reports().history.length, 2);
  assert.equal(db.reports().report?.capture?.added, 0);
  assert.equal(db.reports(summary.reportId).report?.capture?.added, 141);
  assert.deepEqual(requests, urls);
});

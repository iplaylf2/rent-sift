import assert from "node:assert/strict";

import { test, vi } from "vitest";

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
  const { client, pageAt, requests, db } = session(t, async (route) => {
    const url = route.request().url();
    if (url === lianjia) return route.fulfill(html(card.replace("3900", "4800") + card));
    if (url === woaiwojia && !loggedIn) {
      return route.fulfill(html(`<script>location.replace('/user/login/')</script>`));
    }
    return route.fulfill(html(loggedIn ? otherCards : "<input value='private'>"));
  });
  await client.open(lianjia);
  await client.open(woaiwojia);
  const login = pageAt(1);
  await login.waitForURL("**/user/login/");
  const initial = await client.collect({});
  assert.equal(initial.pages[1]?.state, "needs_human");
  assert.deepEqual(
    initial.listings?.map((item) => item.details),
    ["朝阳 / 50㎡"],
  );
  assert.ok(!JSON.stringify(initial).includes("private"));
  assert.equal((await client.open(woaiwojia)).state, "needs_human");
  assert.equal(requests.length, 3);

  loggedIn = true;
  await login.goto(woaiwojia);
  const results = await client.collect({});
  assert.deepEqual(
    results.listings?.map(({ platform, monthlyRent }) => [platform, monthlyRent]),
    [
      ["lianjia", 3900],
      ["5i5j", 4200],
      ["5i5j", 2500],
    ],
  );
  assert.equal(db.search().metrics.total, 0);
  const filtered = await client.collect({ maxRent: 4000, keyword: "整租" }, { save: true });
  assert.equal(filtered.saved, 1);
  assert.deepEqual(
    db.search().items.map(({ title }) => title),
    ["整租·花园"],
  );
  assert.equal(requests.length, 4);
});

test("blocked lists produce no receipt, successful lists can have zero matches", async (t) => {
  const { client, pageAt, requests, db } = session(t, (route) =>
    route.fulfill(html(`${card}<div role="dialog">请完成人机验证</div>`)),
  );
  const blocked = await client.open(lianjia);
  assert.equal(blocked.state, "needs_human");
  assert.equal(blocked.verification, "visible");
  const interrupted = await client.collect({}, { save: true });
  assert.equal(interrupted.reportId, null);
  assert.equal(interrupted.matched, 0);
  assert.equal(db.reports().history.length, 0);
  assert.equal((await client.open(lianjia, true)).state, "needs_human");
  assert.equal((await client.open(`${lianjia}pg2/`)).state, "needs_human");
  const tab = pageAt();
  await tab.setContent(`${card}<input hidden type="password"><div hidden id="captcha"></div>`);
  const empty = await client.collect({ maxRent: 1000 }, { save: true });
  assert.ok(empty.reportId);
  assert.equal(empty.matched, 0);
  assert.equal(empty.pages[0]?.count, 1);
  assert.deepEqual(requests, [lianjia]);
});

for (const [message, state] of [
  ["访问过于频繁，请稍后再试", "rate_limited"],
  ["请完成安全验证", "needs_human"],
] as const) {
  test(`a visible alert over existing cards stops collection with ${state}`, async (t) => {
    const { client, db, requests } = session(t, (route) =>
      route.fulfill(html(card + `<div role="alert">${message}</div>`)),
    );
    const opened = await client.open(lianjia);
    const result = await client.collect({}, { save: true });
    assert.equal(opened.state, state);
    assert.equal(result.reportId, null);
    assert.equal(db.search().metrics.total, 0);
    if (state === "rate_limited") assert.ok(db.blockedUntil("lianjia") > Date.now());
    else assert.deepEqual(client.verification().platforms, ["lianjia"]);
    assert.deepEqual(requests, [lianjia]);
  });
}

test("live regions distinguish visible notices from rental content and hidden alerts", async (t) => {
  const content = card.replace("朝阳", '<span role="status">门禁安全验证</span>');
  const { client, pageAt } = session(t, (route) =>
    route.fulfill(
      html(`<div hidden role="alert">访问过于频繁</div>
      <main aria-live="polite">${content}</main>`),
    ),
  );
  assert.equal((await client.open(lianjia)).state, "ready");
  assert.equal((await client.collect({})).matched, 1);
  await pageAt().setContent(card + '<div role="status">安全验证</div>');
  assert.equal((await client.status()).tabs[0]?.verification, "visible");
  await pageAt().setContent(`<main aria-live="assertive">${content}<p>请求过于频繁</p></main>`);
  assert.equal((await client.status()).tabs[0]?.state, "rate_limited");
});

test("a title alone prompts a check without asserting a visible challenge", async (t) => {
  const { client, pageAt, requests } = session(t, (route) =>
    route.fulfill(html(`<title>CAPTCHA</title>${card}`)),
  );
  const result = await client.open(lianjia);
  assert.equal(result.verification, "title");
  assert.match(result.message, /标题.*未看到验证控件/);
  assert.deepEqual(client.verification().platforms, ["lianjia"]);
  const page = pageAt();
  await page.setContent(card);
  assert.equal((await client.status()).tabs[0]?.state, "ready");
  assert.deepEqual(client.verification().platforms, []);
  await page.setContent('<dialog open>验证码登录<input type="password"></dialog>');
  const login = (await client.status()).tabs[0];
  assert.ok(login);
  assert.equal(login.state, "needs_human");
  assert.equal(login.verification, undefined);
  assert.match(login.message, /登录/);
  assert.deepEqual(requests, [lianjia]);
});

test("recovery requires visible rentals in every challenged tab without a request or save", async (t) => {
  const { client, pageAt, newPage, requests, db } = session(t, (route) =>
    route.fulfill(html("<title>安全检测中</title>正在校验浏览器环境")),
  );
  assert.equal((await client.open(lianjia)).verification, "visible");
  const detail = await newPage();
  await detail.goto(lianjia + "BJ100.html");
  await client.status();
  await pageAt().setContent(`<div hidden>${card}</div>`);
  await detail.setContent("正在加载");
  assert.deepEqual(
    (await client.status()).tabs.map((tab) => tab.verification),
    ["waiting", "waiting"],
  );
  await pageAt().setContent(card);
  await detail.setContent("<dialog open>请先登录</dialog>房屋信息 3900元/月");
  assert.equal((await client.status()).tabs[1]?.state, "needs_human");
  assert.deepEqual(client.verification().recovered, []);
  await detail.setContent("房屋信息 3900元/月");
  await vi.waitFor(() => assert.deepEqual(client.verification().recovered, ["lianjia"]), {
    timeout: 5000,
  });
  assert.deepEqual(client.verification().platforms, []);
  assert.equal(db.search().metrics.total, 0);
  assert.deepEqual(requests, [lianjia, lianjia + "BJ100.html"]);
  assert.equal((await client.collect({})).matched, 1);
  assert.deepEqual(client.verification().recovered, []);
});

test("a placeholder cannot release another list before a valid rental returns", async (t) => {
  const { client, newPage, requests } = session(t, (route) =>
    route.fulfill(html(route.request().url() === lianjia ? card : "<h1>安全验证</h1>")),
  );
  await client.open(lianjia);
  const other = await newPage();
  await other.goto(lianjia + "pg2/");
  assert.equal((await client.status()).tabs[1]?.verification, "visible");
  const placeholder = card.replace("/zufang/BJ100.html", "#").replace("整租·花园", "加载中…");
  await other.setContent(placeholder + card.replace("/zufang/", "https://sh.lianjia.com/zufang/"));
  assert.equal((await client.status()).tabs[1]?.verification, "waiting");
  const result = await client.collect({}, { save: true, includeListings: true });
  assert.deepEqual(result.listings, []);
  assert.equal(result.reportId, null);
  assert.deepEqual(client.verification().platforms, ["lianjia"]);
  await other.setContent(placeholder + card);
  assert.equal((await client.status()).tabs[1]?.state, "ready");
  assert.deepEqual(client.verification().recovered, ["lianjia"]);
  assert.deepEqual(requests, [lianjia, lianjia + "pg2/"]);
});

test("a platform redirect can show verification without becoming a list or exposing its URL", async (t) => {
  const redirect = "https://account.lianjia.com/check/?private=example";
  const { client, pageAt, requests } = session(t, (route) =>
    route.request().url() === lianjia
      ? route.fulfill(html(`<script>location.replace("${redirect}")</script>`))
      : route.fulfill({ status: 403, ...html("<h1>请完成安全校验</h1>") }),
  );
  await client.open(lianjia);
  await pageAt().waitForURL(redirect);
  const state = await client.status();
  assert.equal(state.tabs[0]?.verification, "visible");
  assert.equal(state.tabs[0]?.list, false);
  assert.doesNotMatch(JSON.stringify(state), /private|example|https:/);
  assert.deepEqual((await client.collect({})).listings, []);
  assert.deepEqual(requests, [lianjia, redirect]);
  await pageAt().close();
  assert.deepEqual(client.verification().platforms, []);
});

test("a manual listing jump only opens saved platform details and stops at verification", async (t) => {
  const { client, db, requests, pageAt } = session(t, (route) =>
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
  assert.equal((await client.status()).mode, "idle");
  await assert.rejects(client.openListing(url), /验证/);
  assert.deepEqual(client.verification().platforms, ["5i5j"]);
  await assert.rejects(client.openListing(url), /验证/);
  assert.equal(pageAt().context().pages().length, 1);
  assert.deepEqual(requests, [url]);
  assert.equal(db.reports().history.length, 0);
  await assert.rejects(client.collect({}), /请先打开租房列表/);
});

test("only the managed detail tab is reused and delayed challenges take focus once", async (t) => {
  const { client, db, pageAt, newPage, requests, profile } = session(t, (route) =>
    route.fulfill(html("房屋信息 4200元/月")),
  );
  const urls = [lianjia + "BJ101.html", lianjia + "BJ102.html", lianjia + "BJ103.html"] as const;
  db.save(
    urls.map((url) => ({
      url,
      title: "整租·花园",
      platform: "lianjia",
      city: "北京",
      rentalType: "整租",
      bedrooms: 2,
      monthlyRent: 4200,
      details: "两居",
    })),
  );
  const [first, second, third] = urls;
  await client.openListing(first);
  const managed = pageAt();
  const manual = await newPage();
  await manual.goto(lianjia + "BJ999.html");
  const focus = vi.spyOn(managed, "bringToFront");
  await managed.setContent("<h1>请完成验证</h1>");
  await vi.waitFor(() => assert.equal(focus.mock.calls.length, 1), { timeout: 5000 });
  const reader = new RentalBrowser(() => db, profile);
  await reader.focusVerification("lianjia");
  assert.equal(focus.mock.calls.length, 2);
  await assert.rejects(client.openListing(second), /验证/);
  assert.equal(managed.url(), first);
  await managed.setContent("房屋信息 4200元/月");
  await vi.waitFor(() => assert.deepEqual(reader.verification().recovered, ["lianjia"]), {
    timeout: 5000,
  });
  await assert.rejects(reader.focusVerification("lianjia"), /待验证/);
  vi.spyOn(db, "reserveNavigation").mockReturnValue(0);
  await client.openListing(second);
  assert.equal(managed.url(), second);
  assert.equal(managed.context().pages().length, 2);
  await managed.goto(lianjia + "BJ888.html");
  await client.openListing(third);
  assert.equal(managed.url(), lianjia + "BJ888.html");
  assert.equal(manual.url(), lianjia + "BJ999.html");
  assert.equal(pageAt(2).url(), third);
  assert.deepEqual(requests, [first, manual.url(), second, managed.url(), third]);
});

test("a pause during focus keeps the original detail tab and sends no navigation", async (t) => {
  const { client, db, pageAt, requests } = session(t, (route) =>
    route.fulfill(html("房屋信息 3900元/月")),
  );
  const first = lianjia + "BJ101.html";
  const next = lianjia + "BJ102.html";
  db.save(
    [first, next].map((url) => ({
      url,
      title: "合成房源",
      platform: "lianjia",
      city: "北京",
      details: "朝南",
      rentalType: null,
      bedrooms: null,
      monthlyRent: 3900,
    })),
  );
  await client.openListing(first);
  vi.spyOn(db, "reserveNavigation").mockReturnValue(0);
  vi.spyOn(pageAt(), "bringToFront").mockImplementationOnce(async () => {
    db.pause("lianjia", Date.now() + 60_000);
  });
  await assert.rejects(client.openListing(next), /限流/);
  assert.equal(pageAt().url(), first);
  assert.deepEqual(requests, [first]);
});

test("a detail challenge pauses just that platform and details never count as lists", async (t) => {
  const detail = `${lianjia}BJ100.html`;
  const { client, newPage, requests } = session(t, (route) => {
    const url = route.request().url();
    if (url === detail) return route.fulfill(html("<h1>请完成人机验证</h1>"));
    return route.fulfill(html(url === lianjia ? card : otherCards));
  });
  await client.open(lianjia);
  await client.open(woaiwojia);
  const page = await newPage();
  await page.goto(detail);
  const pending = (await client.status()).tabs.at(-1);
  assert.ok(pending);
  assert.equal(pending.verification, "visible");
  assert.equal(pending.list, false);
  assert.equal((await client.open(lianjia)).state, "needs_human");
  const paused = await client.collect({});
  assert.deepEqual(
    paused.pages.map((p) => p.state),
    ["needs_human", "ready"],
  );
  assert.equal(paused.listings?.length, 2);
  await page.setContent("房屋信息 3900 元/月");
  assert.equal((await client.status()).tabs.at(-1)?.state, "ready");
  assert.equal((await client.collect({})).listings?.length, 3);
  await assert.rejects(client.open(detail), /列表网址/);
  assert.deepEqual(requests, [lianjia, woaiwojia, detail]);
});

test("429 honors Retry-After across tabs and does not block unrelated sites", async (t) => {
  const { client, pageAt, requests, db, profile } = session(t, (route) =>
    route.request().url() === lianjia
      ? route.fulfill({ status: 429, headers: { "Retry-After": "180" }, ...html(card) })
      : route.fulfill(html(otherCards)),
  );
  const limited = await client.open(lianjia);
  assert.equal(limited.state, "rate_limited");
  const otherSession = new RentalBrowser(() => db, profile);
  assert.equal((await otherSession.open(lianjia)).state, "rate_limited");
  assert.ok(limited.retryAfterSeconds && limited.retryAfterSeconds > 170);
  assert.deepEqual((await client.collect({})).listings, []);
  await pageAt().close();
  assert.equal((await client.open("https://hz.lianjia.com/zufang/")).state, "rate_limited");
  assert.equal((await client.open(woaiwojia)).state, "ready");
  assert.deepEqual(requests, [lianjia, woaiwojia]);
});

test("a verification frame's 429 outlasts the frame without denying the main document", async (t) => {
  const { client, db, pageAt, requests } = session(t, (route) =>
    route.fulfill(
      route.request().url() === lianjia
        ? html(card + '<iframe title="安全验证" src="/verify/check"></iframe>')
        : { status: 429, headers: { "Retry-After": "180" }, ...html("请求过于频繁") },
    ),
  );
  await client.open(lianjia);
  await pageAt().waitForLoadState("load");
  await pageAt()
    .locator("iframe")
    .evaluate((frame) => frame.remove());
  const result = await client.collect({}, { save: true });
  assert.equal(result.pages[0]?.state, "rate_limited");
  assert.equal(result.reportId, null);
  assert.ok(db.blockedUntil("lianjia") > Date.now() + 170_000);
  assert.throws(() => client.access.confirm("lianjia"), /冷却/);
  using clock = vi.spyOn(Date, "now");
  clock.mockReturnValue(db.blockedUntil("lianjia") + 1);
  assert.deepEqual((await client.collect({})).listings, []);
  client.access.confirm("lianjia");
  assert.equal((await client.collect({})).matched, 1);
  assert.deepEqual(requests, [lianjia, "https://bj.lianjia.com/verify/check"]);
});

test("frame responses are scoped to the embedding platform", async (t) => {
  const { client, pageAt } = session(t, (route) => {
    const url = route.request().url();
    if (url === lianjia)
      return route.fulfill(
        html(
          card + '<iframe src="https://external.invalid/"></iframe><iframe src="/widget"></iframe>',
        ),
      );
    if (url.endsWith("/widget")) return route.fulfill(html("列表控件"));
    return route.fulfill({ status: 429, ...html("限流") });
  });
  await client.open(lianjia);
  const page = pageAt();
  await page.waitForLoadState("load");
  assert.deepEqual((await client.status()).pauses, []);
  assert.equal((await client.collect({})).matched, 1);
  const widget = page.frame({ url: "**/widget" });
  assert.ok(widget);
  await widget.evaluate(async () => {
    await fetch("/list");
  });
  assert.equal((await client.status()).pauses[0]?.platform, "lianjia");
  assert.deepEqual((await client.collect({})).listings, []);
});

test("concurrent, duplicate and rapid opens do not send extra requests", async (t) => {
  const { client, requests } = session(t, (route) => route.fulfill(html(card)));
  const first = client.open(lianjia);
  assert.equal((await client.open(lianjia)).state, "busy");
  assert.equal((await first).state, "ready");
  assert.equal((await client.open(lianjia)).state, "ready");
  assert.equal((await client.open(`${lianjia}pg2/`)).state, "busy");
  assert.deepEqual(requests, [lianjia]);
});

test("a denied page cannot leak cards and a user navigation restores access", async (t) => {
  const { client, pageAt, requests } = session(t, (route) =>
    route.fulfill({ status: route.request().url() === lianjia ? 403 : 200, ...html(card) }),
  );
  assert.equal((await client.open(lianjia)).state, "needs_human");
  assert.deepEqual((await client.collect({})).listings, []);
  await pageAt().goto(`${lianjia}pg2/`);
  assert.equal((await client.collect({})).listings?.length, 1);
  assert.equal(requests.length, 2);
});

test("an in-page rate limit pauses collection even when old cards remain", async (t) => {
  const { client, pageAt, requests, db } = session(t, (route) =>
    route.request().url() === lianjia
      ? route.fulfill(html(card))
      : route.fulfill({ status: 429, body: "slow down" }),
  );
  await client.open(lianjia);
  const tab = pageAt();
  await tab.evaluate(async () => {
    await fetch("/list");
  });
  const result = await client.collect({});
  assert.equal(result.pages[0]?.state, "rate_limited");
  assert.deepEqual(result.listings, []);
  assert.throws(() => client.access.confirm("lianjia"), /冷却/);
  using clock = vi.spyOn(Date, "now");
  clock.mockReturnValue(db.blockedUntil("lianjia") + 1);
  assert.equal((await client.status()).tabs[0]?.state, "rate_limited");
  const expired = await client.collect({}, { save: true, includeListings: true });
  assert.deepEqual(expired.listings, []);
  assert.equal(expired.reportId, null);
  client.access.confirm("lianjia");
  assert.equal(db.search().metrics.total, 0);
  assert.equal((await client.collect({})).matched, 1);
  assert.deepEqual(requests, [lianjia, "https://bj.lianjia.com/list"]);
});

test("a late challenge discards earlier tabs of that platform from previews and receipts", async (t) => {
  const next = lianjia + "pg2/";
  const { client, newPage, db, requests } = session(t, (route) =>
    route.fulfill(html(route.request().url() === woaiwojia ? otherCards : card)),
  );
  await client.open(lianjia);
  const second = await newPage();
  await second.goto(next);
  await client.status();
  const challenge = async () => {
    await second.evaluate(() => {
      const dialog = document.createElement("dialog");
      dialog.open = true;
      dialog.innerText = "请完成人机验证";
      document.body.append(dialog);
    });
  };
  await challenge();
  const preview = await client.collect({});
  assert.deepEqual(preview.listings, []);
  assert.deepEqual(
    preview.pages.map((p) => p.count),
    [0, 0],
  );
  assert.equal((await client.collect({}, { save: true })).reportId, null);
  await second.setContent(card);
  await client.status();
  await client.open(woaiwojia);
  await challenge();
  const capture = await client.collect({}, { save: true, includeListings: true });
  assert.equal(capture.saved, 2);
  assert.deepEqual(
    capture.pages.map((p) => p.count),
    [0, 0, 2],
  );
  assert.equal(capture.duplicates, 0);
  assert.equal(db.search({ platform: "lianjia" }).metrics.total, 0);
  assert.equal(db.reports().report?.capture?.matched, 2);
  assert.deepEqual(requests, [lianjia, next, woaiwojia]);
});

test("visible throttling pauses the platform after the notice disappears", async (t) => {
  const { client, pageAt, requests } = session(t, (route) =>
    route.fulfill(html("<h1>访问过于频繁，请完成安全验证</h1>" + card)),
  );
  assert.equal((await client.open(lianjia)).state, "rate_limited");
  await pageAt().setContent(card);
  assert.deepEqual((await client.collect({})).listings, []);
  assert.deepEqual(requests, [lianjia]);
});

const loginEntry = '<span class="typeShowUser"><span class="btn-login">登录</span>/注册</span>';

test("Lianjia waits for the header and opens the in-page dialog just once", async (t) => {
  const { client, pageAt, requests } = session(t, (route) =>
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
  const page = pageAt();
  assert.equal((await client.open(lianjia, true)).state, "needs_human");
  assert.equal(await page.getByText("短信登录").isVisible(), true);
  assert.deepEqual((await client.collect({})).listings, []);
  await page.locator(".login-panel").evaluate((node) => node.setAttribute("hidden", ""));
  assert.equal((await client.collect({})).listings?.length, 1);
  assert.deepEqual(requests, [lianjia]);
});

test("login does not activate links, forms, ambiguous controls or challenges", async (t) => {
  const { client, pageAt, requests } = session(t, (route) => route.fulfill(html(card)));
  await client.open(lianjia);
  const tab = pageAt();
  for (const body of [
    `<form>${loginEntry}</form>`,
    `<a href="https://elsewhere.invalid/">${loginEntry}</a>`,
    loginEntry + loginEntry,
    `${loginEntry}<div role="dialog">安全验证</div>`,
  ]) {
    await tab.setContent(`<div onclick="this.dataset.clicked = 'yes'">${body}</div>`);
    assert.equal((await client.open(lianjia, true)).state, "needs_human");
    assert.equal(await tab.locator("[data-clicked]").count(), 0);
  }
  assert.deepEqual(requests, [lianjia]);
});

test("5i5j reuses a separately opened login page", async (t) => {
  const login = "https://bj.5i5j.com/user/login/?preUrl=%2Fsmart%2Fzufang%2F";
  const { client, newPage, requests } = session(t, (route) =>
    route.fulfill(html('<input type="password">' + otherCards)),
  );
  const page = await newPage();
  await page.goto(login);
  assert.equal((await client.open(woaiwojia, true)).state, "needs_human");
  assert.equal((await client.open(woaiwojia)).state, "needs_human");
  assert.deepEqual(requests, [login]);
  assert.equal(page.url(), login);
});

test("an unreachable fixed header asks the user to widen the window without clicking", async (t) => {
  const { client, requests, pageAt } = session(t, (route) =>
    route.fulfill(
      html(`
      <span id="home-login-btn" style="position:fixed;left:120vw"
        onclick="this.dataset.clicked='yes'">登录</span>`),
    ),
  );
  const result = await client.open(woaiwojia, true);
  assert.equal(result.state, "needs_human");
  assert.match(result.message, /拉宽原窗口/);
  assert.equal(await pageAt().locator("[data-clicked]").count(), 0);
  assert.deepEqual(requests, ["https://bj.5i5j.com/"]);
});

test("5i5j reveals the city homepage login and only collects the subsequent list", async (t) => {
  const home = "https://bj.5i5j.com/";
  const url = "https://bj.5i5j.com/smart/zufang/?area=test";
  const { client, newPage, requests } = session(t, (route) =>
    route.fulfill(
      html(`
      <header style="width:1500px;text-align:right">
        <span id="home-login-btn" onclick="document.querySelector('dialog').showModal()">登录</span>
      </header>
      <dialog><div>扫码登录</div><div>短信登录</div><div>密码登录</div></dialog>
      ${otherCards}`),
    ),
  );
  const page = await newPage();
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(home + "?source=example");
  const result = await client.open(url, true);
  assert.ok(await page.locator("dialog").isVisible());
  assert.equal(result.state, "needs_human");
  assert.match(result.message, /已打开登录弹窗/);
  assert.equal((await client.open(url)).state, "needs_human");
  assert.equal((await client.open(url, true)).state, "needs_human");
  await assert.rejects(client.collect({}), /请先打开租房列表/);
  await page.keyboard.press("Escape");
  await page.goto(url);
  assert.equal((await client.open(url)).state, "ready");
  assert.equal((await client.collect({})).listings?.length, 2);
  assert.deepEqual(requests, [home + "?source=example", url]);
});

test("status reports visible account controls without navigation or private details", async (t) => {
  const { client, requests, pageAt } = session(t, (route) =>
    route.fulfill(
      html(
        route.request().url() === lianjia
          ? `<header><button>退出登录</button><span>个人资料</span></header>${card}`
          : `<a id="login-nav" href="/user/login/">登录</a>${otherCards}`,
      ),
    ),
  );
  assert.deepEqual(await client.status(), { mode: "idle", tabs: [], pauses: [] });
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
  const page = pageAt();
  await page.setContent(card);
  assert.equal((await client.status()).tabs[0]?.account, undefined);
  await page.setContent(`${loginEntry}<dialog open>安全验证</dialog>`);
  const prompt = (await client.status()).tabs[0];
  assert.ok(prompt);
  assert.equal(prompt.state, "needs_human");
  assert.equal(prompt.account, undefined);
  await client.focus(prompt.id);
  await page.close();
  await assert.rejects(client.focus(prompt.id), /已关闭/);
  assert.equal((await client.status()).tabs.length, 1);
  assert.deepEqual(requests, [lianjia, woaiwojia]);
});

test("collect deduplicates across tabs and returns saved details only on request", async (t) => {
  const next = lianjia + "pg2/";
  const { db, client, newPage, requests } = session(t, (route) =>
    route.fulfill(
      html(route.request().url() === next ? card + card.replace("BJ100", "BJ200") : card),
    ),
  );
  await client.open(lianjia);
  const tab = await newPage();
  await tab.goto(next);
  const summary = await client.collect({}, { save: true });
  assert.equal("listings" in summary, false);
  assert.ok(summary.reportId);
  const repeat = await client.collect({}, { save: true, includeListings: true });
  assert.equal(repeat.listings?.length, 2);
  assert.equal(repeat.added, 0);
  assert.equal(repeat.saved, 2);
  const receipt = db.reports(summary.reportId).report?.capture;
  assert.ok(receipt);
  assert.equal(receipt.duplicates, 1);
  assert.equal(receipt.added, 2);
  assert.equal(db.reports().report?.capture?.added, 0);
  assert.deepEqual(requests, [lianjia, next]);
});

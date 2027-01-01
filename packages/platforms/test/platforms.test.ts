import assert from "node:assert/strict";

import { platformPage, platforms } from "@rent-sift/platforms";
import { listingReader } from "@rent-sift/platforms/listings";
import { test } from "vitest";

test("platform examples resolve to distinct registered platforms", () => {
  assert.equal(new Set(platforms.map(({ id }) => id)).size, platforms.length);
  for (const site of platforms) {
    const url = new URL(site.example);
    const page = platformPage(url);
    assert.equal(page?.kind, "list");
    assert.equal(page.site, site);
    assert.equal(site.listUrl(site.city(url)), url.href);
    assert.equal(site.listUrl("未知城市"), undefined);
  }
});

test("city codes are platform-specific and unknown hosts stay distinct", () => {
  const a = new URL("https://sz.5i5j.com/zufang/");
  const b = new URL("https://sz.lianjia.com/zufang/");
  const woaiwojia = platformPage(a)?.site;
  const lianjia = platformPage(b)?.site;
  assert.ok(woaiwojia);
  assert.ok(lianjia);
  assert.equal(woaiwojia.city(a), "苏州");
  assert.equal(lianjia.city(b), "深圳");
  assert.equal(woaiwojia.listUrl("深圳"), undefined);
  assert.equal(lianjia.listUrl("苏州"), "https://su.lianjia.com/zufang/");
  a.hostname = "unknown.5i5j.com";
  b.hostname = "unknown.lianjia.com";
  assert.notEqual(woaiwojia.city(a), lianjia.city(b));
});

const kind = (url: string) => platformPage(new URL(url))?.kind;

test("URL classification checks origins and distinguishes details from lists", () => {
  assert.equal(kind("https://sh.5i5j.com/zufang/subway/"), "list");
  assert.equal(kind("https://sh.lianjia.com/zufang/pg3/"), "list");
  assert.equal(kind("https://sh.lianjia.com/zufang/SH123.html"), "detail");
  assert.equal(kind("https://bj.lianjia.com/ditiezufangother/"), "other");
  assert.equal(kind("https://bj.5i5j.com/user/login/?preUrl=/zufang/"), "login");
  for (const url of [
    "https://bj.lianjia.com.invalid/zufang/",
    "https://evil5i5j.com/zufang/",
    "https://user:pass@hz.5i5j.com/zu/",
    "http://bj.5i5j.com/zufang/",
    "https://sh.lianjia.com:8080/zufang/",
    "file:///zufang/",
  ])
    assert.equal(kind(url), undefined, url);
});

test("subway lists accept regular rental details and keep non-monthly prices unknown", () => {
  const page = new URL("https://bj.lianjia.com/ditiezufang/li123/pg2/");
  const list = platformPage(page);
  assert.equal(list?.kind, "list");
  const { read } = listingReader(list);
  const card = {
    title: "  整租  两居 ",
    href: "/zufang/BJ100.html?ref=ad#map",
    price: "4,300 元/月",
    details: "朝阳",
  };
  const listing = read(card);
  assert.deepEqual(listing, {
    platform: "lianjia",
    city: "北京",
    title: "整租 两居",
    url: "https://bj.lianjia.com/zufang/BJ100.html",
    monthlyRent: 4300,
    bedrooms: 2,
    rentalType: "整租",
    details: "朝阳",
  });
  assert.equal(read({ ...card, title: "  " }), undefined);
  for (const href of [
    "https://user@bj.lianjia.com/zufang/1.html",
    "javascript:alert(1)",
    "//sh.lianjia.com/zufang/1.html",
    "/zufang/pg2/",
    "/ditiezufang/li456/",
  ]) {
    assert.equal(read({ ...card, href }), undefined);
  }
  for (const price of [
    "面议",
    "200元/天",
    "3000-4500元/月",
    "",
    "0元/月",
    "9007199254740992元/月",
  ]) {
    assert.equal(read({ ...card, price })?.monthlyRent, null);
  }
});

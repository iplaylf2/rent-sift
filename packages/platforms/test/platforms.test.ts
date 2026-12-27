import assert from "node:assert/strict";

import { platformFor, platforms } from "@rent-sift/platforms";
import { parseListing } from "@rent-sift/platforms/listings";
import { test } from "vitest";

test("platform examples resolve to distinct registered platforms", () => {
  assert.equal(new Set(platforms.map(({ id }) => id)).size, platforms.length);
  for (const site of platforms) assert.equal(platformFor(new URL(site.example)), site);
});

function city(host: string) {
  const page = new URL(`https://${host}/zufang/`);
  return platformFor(page)?.city(page);
}

test("city codes are platform-specific and unknown hosts stay distinct", () => {
  assert.equal(city("sz.5i5j.com"), "苏州");
  assert.equal(city("su.lianjia.com"), "苏州");
  assert.equal(city("sz.lianjia.com"), "深圳");
  assert.notEqual(city("unknown.5i5j.com"), city("unknown.lianjia.com"));
});

test("only rental lists on a supported city host can be opened", () => {
  assert.equal(platformFor(new URL("https://sh.5i5j.com/zufang/subway/"))?.id, "5i5j");
  assert.equal(platformFor(new URL("https://sh.lianjia.com/zufang/pg3/"))?.id, "lianjia");
  for (const url of [
    "https://bj.lianjia.com.invalid/zufang/",
    "https://evil5i5j.com/zufang/",
    "https://user:pass@hz.5i5j.com/zu/",
    "http://bj.5i5j.com/zufang/",
    "https://sh.lianjia.com:8080/zufang/",
    "https://sh.lianjia.com/zufang/SH123.html",
    "https://bj.5i5j.com/user/login/?preUrl=/zufang/",
    "file:///zufang/",
  ]) {
    assert.equal(platformFor(new URL(url)), undefined, url);
  }
});

test("validate detail links and keep non-monthly prices unknown", () => {
  const page = new URL("https://bj.lianjia.com/zufang/");
  const site = platformFor(page);
  assert.ok(site);
  const card = {
    title: "  整租  两居 ",
    href: "/zufang/BJ100.html?ref=ad#map",
    price: "4,300 元/月",
    details: "朝阳",
  };
  const listing = parseListing(site, page, card);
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
  for (const href of ["javascript:alert(1)", "//example.org/zufang/1.html", "/zufang/pg2/"]) {
    assert.equal(parseListing(site, page, { ...card, href }), undefined);
  }
  for (const price of ["面议", "200元/天", "3000-4500元/月", "", "0元/月"]) {
    assert.equal(parseListing(site, page, { ...card, price })?.monthlyRent, null);
  }
});

test("city links round-trip on each platform without guessing unknown city codes", () => {
  for (const site of platforms) {
    const name = site.city(new URL(site.example));
    const url = site.listUrl(name);
    assert.ok(url);
    assert.equal(platformFor(new URL(url)), site);
    assert.equal(site.city(new URL(url)), name);
    assert.equal(site.listUrl("未知城市"), undefined);
  }
  const a = platformFor(new URL("https://sz.5i5j.com/zufang/"));
  const b = platformFor(new URL("https://su.lianjia.com/zufang/"));
  assert.ok(a && b);
  assert.equal(a.listUrl("深圳"), undefined);
  assert.equal(b.listUrl("深圳"), "https://sz.lianjia.com/zufang/");
  assert.equal(b.listUrl("苏州"), "https://su.lianjia.com/zufang/");
});

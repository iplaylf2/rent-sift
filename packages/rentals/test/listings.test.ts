import assert from "node:assert/strict";
import test from "node:test";

import { parseListing, platformFor, platforms, sift } from "@rent-sift/rentals";

await test("platform examples resolve to distinct registered platforms", () => {
  assert.equal(new Set(platforms.map(({ id }) => id)).size, platforms.length);
  for (const site of platforms) assert.equal(platformFor(new URL(site.example)), site);
});

function city(host: string) {
  const page = new URL(`https://${host}/zufang/`);
  return platformFor(page)?.city(page);
}

await test("city codes are platform-specific and unknown hosts stay distinct", () => {
  assert.equal(city("sz.5i5j.com"), "苏州");
  assert.equal(city("su.lianjia.com"), "苏州");
  assert.equal(city("sz.lianjia.com"), "深圳");
  assert.notEqual(city("unknown.5i5j.com"), city("unknown.lianjia.com"));
});

await test("only rental lists on a supported city host can be opened", () => {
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

await test("validate detail links and keep non-monthly prices unknown", () => {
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
    details: "朝阳",
  });
  for (const href of ["javascript:alert(1)", "//example.org/zufang/1.html", "/zufang/pg2/"]) {
    assert.equal(parseListing(site, page, { ...card, href }), undefined);
  }
  for (const price of ["面议", "200元/天", "3000-4500元/月", "", "0元/月"]) {
    assert.equal(parseListing(site, page, { ...card, price })?.monthlyRent, null);
  }
});

await test("deduplicate by listing URL and apply the monthly budget and keyword together", () => {
  const listing = {
    platform: "lianjia",
    city: "北京",
    url: "https://bj.lianjia.com/zufang/BJ100.html",
    title: "整租",
    monthlyRent: 4300,
    details: "朝阳",
  };
  const unknown = {
    ...listing,
    url: "https://bj.lianjia.com/zufang/BJ101.html",
    monthlyRent: null,
  };
  assert.deepEqual(sift([listing, listing, unknown], { maxRent: 4300, keyword: "朝阳" }), [
    listing,
  ]);
  assert.deepEqual(sift([listing], { maxRent: 4299 }), []);
  assert.deepEqual(sift([listing], { keyword: "合租" }), []);
  assert.deepEqual(sift([listing, unknown], { keyword: "整租" }), [listing, unknown]);
});

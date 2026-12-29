import assert from "node:assert/strict";

import { platformFor, platforms } from "@rent-sift/platforms";
import { listingReader } from "@rent-sift/platforms/listings";
import { test } from "vitest";

test("platform examples resolve to distinct registered platforms", () => {
  assert.equal(new Set(platforms.map(({ id }) => id)).size, platforms.length);
  for (const site of platforms) {
    const url = new URL(site.example);
    assert.equal(platformFor(url), site);
    assert.equal(site.listUrl(site.city(url)), url.href);
    assert.equal(site.listUrl("未知城市"), undefined);
  }
});

test("city codes are platform-specific and unknown hosts stay distinct", () => {
  const a = new URL("https://sz.5i5j.com/zufang/");
  const b = new URL("https://sz.lianjia.com/zufang/");
  const woaiwojia = platformFor(a)!;
  const lianjia = platformFor(b)!;
  assert.equal(woaiwojia.city(a), "苏州");
  assert.equal(lianjia.city(b), "深圳");
  assert.equal(woaiwojia.listUrl("深圳"), undefined);
  assert.equal(lianjia.listUrl("苏州"), "https://su.lianjia.com/zufang/");
  a.hostname = "unknown.5i5j.com";
  b.hostname = "unknown.lianjia.com";
  assert.notEqual(woaiwojia.city(a), lianjia.city(b));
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
  const read = listingReader(platformFor(page)!, page)!;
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
    "//example.org/zufang/1.html",
    "/zufang/pg2/",
  ]) {
    assert.equal(read({ ...card, href }), undefined);
  }
  for (const price of ["面议", "200元/天", "3000-4500元/月", "", "0元/月"]) {
    assert.equal(read({ ...card, price })?.monthlyRent, null);
  }
});

test("validate structured fields supplied by a platform adapter", () => {
  const page = new URL("https://bj.lianjia.com/zufang/");
  const read = listingReader(
    {
      ...platformFor(page)!,
      readCard: ({ title, details }, city) => ({
        city,
        title,
        details: "",
        monthlyRent: null,
        rentalType: "整租",
        bedrooms: Number(details),
      }),
    },
    page,
  )!;
  const card = { title: "花园", href: "/zufang/BJ100.html", price: "", details: "3" };
  assert.equal(read(card)?.bedrooms, 3);
  assert.equal(read({ ...card, details: "-1" }), undefined);
});

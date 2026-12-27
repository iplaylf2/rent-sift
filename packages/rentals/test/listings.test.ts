import assert from "node:assert/strict";

import { sift } from "@rent-sift/rentals";
import { test } from "vitest";

test("deduplicate by listing URL and apply the monthly budget and keyword together", () => {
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

test("portable filters keep transit destinations separate from mandatory text", () => {
  const listing = {
    platform: "new-source",
    url: "https://new-source.example/listing",
    city: "上海",
    title: "整租 · 花园",
    monthlyRent: 4100,
    details: "2室1厅1卫 · 地铁直达",
  };
  const query = { city: "上海", rentalType: "整租", bedrooms: 2, minRent: 4100 } as const;
  for (const details of ["2室1厅1卫", "2 居", "二居室", "两居", "两室一厅"]) {
    const item = { ...listing, details };
    assert.deepEqual(sift([item], query), [item]);
  }
  for (const changes of [
    { title: "合租" },
    { title: "合租或整租" },
    { title: "花园" },
    { city: "北京" },
    { details: "12室" },
    { details: "三居" },
    { details: "两室可改三居" },
    { details: "未知" },
    { monthlyRent: null },
    { monthlyRent: 4099 },
  ]) {
    assert.deepEqual(sift([{ ...listing, ...changes }], query), []);
  }
});

import assert from "node:assert/strict";

import { Catalog } from "@rent-sift/catalog";
import { test } from "vitest";

import { exportListings, importListings } from "../src/sharing.ts";

const home = {
  platform: "5i5j",
  url: "https://hz.5i5j.com/zufang/123.html",
  city: "杭州",
  title: "整租 · 春晓",
  details: "两室 · 朝南",
  monthlyRent: 3300,
  rentalType: "整租",
  bedrooms: 2,
  lastSeen: 100,
} as const;
const second = { ...home, url: "https://hz.5i5j.com/zufang/124.html", monthlyRent: null };

function file(...listings: unknown[]) {
  return JSON.stringify({ format: "rent-sift", version: 1, listings });
}

test("sharing uses the current filtered quotes, without personal state or older prices", () => {
  using db = new Catalog(":memory:");
  db.save([{ ...home, monthlyRent: 3500 }], 10);
  db.save([home, second], 100);
  db.star(home.url, true);
  db.setPreferences({ filters: {}, notes: "私密" });
  db.publish({
    title: "私密分析",
    summary: "小结",
    caveat: "提醒",
    candidates: [{ url: home.url, reason: "采光" }],
  });
  const exported = exportListings(db, { starred: true, reduced: true, page: 2 });
  assert.deepEqual(
    exported.map((row) => ({ ...row })),
    [home],
  );
  assert.deepEqual(
    exportListings(db, { order: "low" }).map((row) => row.url),
    [home.url, second.url],
  );
  assert.throws(() => db.snapshots({}, 1), /缩小筛选范围/);
});

test("imports keep the first occurrence per link and never replace a local quote, even after preview", () => {
  using db = new Catalog(":memory:");
  const text = file(home, second, { ...second, monthlyRent: 3500 });
  const preview = importListings(db, text, true);
  assert.equal(preview.added, 2);
  assert.equal(preview.skipped, 1);
  assert.equal(db.search().metrics.total, 0);
  db.save([{ ...home, monthlyRent: 3000 }], 40);
  db.star(home.url, true);
  const result = importListings(db, text, false);
  assert.equal(result.added, 1);
  assert.equal(result.skipped, 2);
  assert.equal(importListings(db, text, false).added, 0);
  assert.equal(db.search({ starred: true }).items[0]?.monthlyRent, 3000);
  assert.deepEqual(
    db.history(home.url).map((row) => ({ ...row })),
    [{ seen: 40, rent: 3000 }],
  );
  assert.deepEqual(
    db.history(second.url).map((row) => ({ ...row })),
    [{ seen: 100, rent: null }],
  );
  assert.equal(db.reports().history.length, 0);
  assert.equal(db.getPreferences(), null);
});

test("unsupported, malformed or unsafe files fail as a whole", () => {
  using db = new Catalog(":memory:");
  for (const text of [
    "bad",
    file(),
    file(home).replace('"version":1', '"version":2'),
    file(home).replace("rent-sift", "unrelated"),
    file(...Array.from({ length: 5001 }, () => home)),
    "中".repeat(3500000),
  ])
    assert.throws(() => importListings(db, text, false), /JSON|版本|套房源|10 MB/);

  for (const change of [
    { url: "https://outside.invalid/zufang/125.html" },
    { url: second.url + "?token=private" },
    { url: "https://user@hz.5i5j.com/zufang/125.html" },
    { url: "https://hz.5i5j.com/zufang/" },
    { platform: "lianjia" },
    { city: "深圳" },
    { title: " " },
    { details: "截断\0尾部" },
    { monthlyRent: -1 },
    { monthlyRent: 1e30 },
    { lastSeen: Date.now() + 86400000 },
    { starred: 1 },
    { bedrooms: 1.5 },
  ]) {
    const text = file(home, { ...second, ...change });
    assert.throws(() => importListings(db, text, true), /第 2 套/);
    assert.throws(() => importListings(db, text, false), /第 2 套/);
  }
  assert.equal(db.search().metrics.total, 0);
});

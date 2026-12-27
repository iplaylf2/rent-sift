import assert from "node:assert/strict";

import { type Rental, listing, matches, preferences, uniqueListings } from "@rent-sift/rentals";
import { bedroomCount, rentalType } from "@rent-sift/rentals/text";
import { test } from "vitest";

const home: Rental = {
  city: "示例市",
  title: "花园公寓",
  monthlyRent: 4100,
  details: "电梯 · 南向",
  rentalType: "整租",
  bedrooms: 2,
};

test("matching uses structured facts without requiring a platform, URL or destination keywords", () => {
  const { filters } = preferences.assert({
    filters: { city: "示例市", rentalType: "整租", bedrooms: 2, minRent: 4100, maxRent: 4100 },
    publicTransit: [{ destination: "中央公园" }],
  });
  assert.ok(matches(home, filters));
  const changes: Partial<Rental>[] = [
    { rentalType: "合租" },
    { rentalType: null },
    { city: "另一座城" },
    { bedrooms: 12 },
    { bedrooms: 1 },
    { bedrooms: null, title: "整租·两室" },
    { monthlyRent: null },
    { monthlyRent: 4099 },
    { monthlyRent: 4101 },
  ];
  for (const fields of changes) assert.equal(matches({ ...home, ...fields }, filters), false);
});

test("sifting deduplicates one source link and preserves separate offers for the same home", () => {
  const a = listing.assert({ ...home, platform: "a", url: "https://a.invalid/item/1" });
  const b = listing.assert({
    ...home,
    platform: "b",
    url: "https://b.invalid/item/1",
    monthlyRent: null,
  });
  assert.deepEqual(uniqueListings([a, a, b]), [a, b]);
  assert.ok(matches(a, { keyword: "花园" }));
  assert.ok(matches(b, { keyword: "南向" }));
  assert.equal(matches(a, { keyword: "北向" }), false);
  assert.equal(listing.allows({ ...a, bedrooms: -1 }), false);
  assert.equal(listing.allows({ ...a, url: "http://a.invalid/1" }), false);
  assert.equal(listing.allows({ ...a, monthlyRent: Infinity }), false);
  assert.equal(listing.allows({ ...a, extra: true }), false);
});

test("preferences normalize text and reject invalid nested fields and ranges", () => {
  assert.deepEqual(
    preferences.assert({
      filters: { city: "  示例城 ", keyword: " 电梯 " },
      publicTransit: [{ destination: " 中心站 ", maxTransfers: 0 }],
      notes: " 朝南 ",
    }),
    {
      filters: { city: "示例城", keyword: "电梯" },
      publicTransit: [{ destination: "中心站", maxTransfers: 0 }],
      notes: "朝南",
    },
  );
  for (const value of [
    { filters: [], notes: "示例" },
    { filters: { bedrooms: Number.MAX_SAFE_INTEGER + 1 } },
    { filters: { minRent: 4000, maxRent: 3900 } },
    { filters: {}, publicTransit: [] },
    { filters: {}, publicTransit: [{ destination: "   " }] },
    { filters: {}, publicTransit: [{ destination: "中心站", extra: true }] },
    { filters: {}, notes: "   " },
  ])
    assert.throws(() => preferences.assert(value));
});

test("free text normalization keeps conflicting and missing facts unknown", () => {
  for (const text of ["2室1厅1卫", "2 居", "二居室", "两居", "两室一厅"])
    assert.equal(bedroomCount(text), 2);
  assert.equal(bedroomCount("12室"), 12);
  assert.equal(bedroomCount("两室可改三居"), null);
  assert.equal(bedroomCount("主卧"), null);
  assert.equal(rentalType("合租或整租"), null);
  assert.equal(rentalType("公寓"), null);
  assert.equal(rentalType("合租"), "合租");
});

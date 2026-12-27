import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Catalog } from "@rent-sift/catalog";
import { type Listing, matches } from "@rent-sift/rentals";
import { test } from "vitest";

function listing(id: number, monthlyRent: number | null): Listing {
  return {
    url: `https://alpha.invalid/home/${id}`,
    platform: "alpha",
    city: "杭州",
    title: "整租·西苑",
    details: "西湖区 65㎡",
    monthlyRent,
    rentalType: "整租",
    bedrooms: null,
  };
}

test("connections share a durable catalog, preserve stars and record price transitions only", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-"));
  const path = join(dir.path, "catalog.sqlite3");
  const record = listing(1, 3600);
  {
    using writer = new Catalog(path);
    using reader = new Catalog(path);
    assert.equal(writer.save([record, record], 10), 1);
    reader.star(record.url, true);
    writer.save([record], 20);
    writer.save([listing(1, 3300)], 30);
    assert.equal(writer.save([record], 25), 0);
    const report = reader.search({ starred: true, reduced: true });
    assert.equal(report.metrics.reductions, 1);
    assert.equal(report.items[0]?.firstSeen, 10);
    assert.equal(report.items[0]?.lastSeen, 30);
    assert.equal(report.items[0]?.previousRent, 3600);
    assert.equal(report.items[0]?.monthlyRent, 3300);
  }
  using reopened = new Catalog(path);
  assert.deepEqual(
    reopened.history(record.url).map((p) => [p.seen, p.rent]),
    [
      [10, 3600],
      [30, 3300],
    ],
  );
  reopened.remove(record.url);
  assert.deepEqual(reopened.history(record.url), []);
  assert.equal(reopened.search().metrics.total, 0);
});

test.each([1, 2])("upgrading schema %i preserves history, preferences and cooldowns", (version) => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-"));
  const path = join(dir.path, "catalog.sqlite3");
  const filters = { city: "杭州", rentalType: "整租", bedrooms: 2 } as const;
  const rows: Listing[] = [
    { ...listing(1, 2300), bedrooms: 2, details: "两室一厅" },
    { ...listing(2, 3400), bedrooms: 2, details: "2 居室", platform: "another" },
    { ...listing(3, 3200), bedrooms: 2, rentalType: "合租", details: "2室1厅", title: "合租" },
    listing(4, 2800),
  ];
  {
    using db = new Catalog(path);
    db.save(rows);
    if (version === 2) db.setPreferences({ filters });
    db.pause("alpha", 42000);
  }
  {
    using legacy = new DatabaseSync(path);
    legacy.exec(
      "ALTER TABLE listing DROP COLUMN rentalType; ALTER TABLE listing DROP COLUMN bedrooms",
    );
    if (version === 1) legacy.exec("DROP TABLE preferences");
    legacy.exec(`PRAGMA user_version = ${version}`);
  }
  using reader = new Catalog(path, { readOnly: true });
  assert.deepEqual(reader.getPreferences(), version === 1 ? null : { filters });
  assert.equal(reader.search(filters).metrics.total, 2);
  {
    using writer = new Catalog(path);
    if (version === 1) writer.setPreferences({ filters });
  }
  using reopened = new Catalog(path);
  assert.deepEqual(reopened.getPreferences(), { filters });
  assert.deepEqual(reader.getPreferences(), { filters });
  assert.equal(reader.blockedUntil("alpha"), 42000);
  assert.equal(reader.history(rows[0]!.url).length, 1);
  assert.equal(reader.analyze(filters).metrics.total, 2);
  assert.deepEqual(
    reader.search(filters).items.map((row) => row.url),
    rows.filter((item) => matches(item, filters)).map((row) => row.url),
  );
});

test("aggregates share filter scope, exclude unknown prices and treat search text literally", () => {
  using db = new Catalog(":memory:");
  db.save([
    listing(1, 3800),
    listing(2, 3200),
    listing(3, null),
    {
      ...listing(4, 9200),
      platform: "beta",
      city: "北京",
      url: "https://beta.invalid/home/88",
    },
  ]);
  assert.equal(db.search().metrics.cityCount, 2);
  const report = db.search({ city: "杭州", keyword: "西湖", order: "low" });
  assert.equal(report.metrics.total, 3);
  assert.equal(report.metrics.priced, 2);
  assert.equal(report.metrics.median, 3500);
  assert.deepEqual(
    report.items.map((item) => item.monthlyRent),
    [3200, 3800, null],
  );
  assert.deepEqual(
    report.buckets.map((b) => [b.start, b.total]),
    [
      [3000, 1],
      [3500, 1],
    ],
  );
  assert.equal(report.sources[0]?.median, 3500);
  assert.equal(db.search({ platform: "alpha", maxRent: 3200 }).metrics.total, 1);
  assert.equal(db.search({ keyword: "%' OR 1=1 --" }).metrics.total, 0);
  assert.equal(db.search({ minRent: 10000 }).metrics.median, null);
});

test("one invalid row rolls back the batch, while pagination leaves totals intact", () => {
  using db = new Catalog(":memory:");
  assert.throws(() => db.save([listing(1, 8000), listing(2, -10)]));
  assert.equal(db.search().metrics.total, 0);
  db.save(Array.from({ length: 25 }, (_, i) => listing(i, 1000 + i)));
  const report = db.search({ order: "high", page: 3 });
  assert.equal(report.metrics.total, 25);
  assert.equal(report.page, 2);
  assert.equal(report.items.length, 5);
  assert.equal(report.items.at(-1)?.monthlyRent, 1000);
});

test("desktop and MCP reserve navigation and share the longest cooldown per platform", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-"));
  const path = join(dir.path, "catalog.sqlite3");
  using desktop = new Catalog(path);
  using mcp = new Catalog(path);
  assert.equal(desktop.reserveNavigation("a", 1000, 5000), 0);
  assert.equal(mcp.reserveNavigation("a", 2000, 5000), 4000);
  mcp.pause("a", 90000);
  desktop.pause("a", 65000);
  assert.equal(desktop.blockedUntil("a"), 90000);
  assert.equal(mcp.reserveNavigation("a", 6000, 5000), 84000);
  assert.equal(desktop.reserveNavigation("b", 6000, 5000), 0);
  assert.equal(desktop.reserveNavigation("a", 90000, 5000), 0);
});

test(
  "independent processes racing to create the same file all retain their writes",
  {
    timeout: 15000,
  },
  async (t) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-"));
    const path = join(dir.path, "catalog.sqlite3");
    const script = `
    import { Catalog } from "@rent-sift/catalog";
    console.log("ready");
    for await (const _ of process.stdin) {
      using db = new Catalog(process.argv[1]);
      db.save([JSON.parse(process.argv[2])]);
    }
  `;
    const writers = Array.from({ length: 4 }, (_, id) => {
      const child = spawn(
        process.execPath,
        ["--input-type=module", "-e", script, path, JSON.stringify(listing(id, 3200))],
        {
          cwd: new URL("../", import.meta.url),
          stdio: ["pipe", "pipe", "inherit"],
        },
      );
      t.onTestFinished(() => {
        child.kill();
      });
      return { child, ready: once(child.stdout, "data"), done: once(child, "close") };
    });
    await Promise.all(writers.map((writer) => writer.ready));
    for (const { child } of writers) child.stdin.end("start");
    const exits = await Promise.all(writers.map((writer) => writer.done));
    for (const [code] of exits) assert.equal(code, 0);
    using db = new Catalog(path);
    assert.equal(db.search().metrics.total, writers.length);
  },
);

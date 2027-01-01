import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Catalog } from "@rent-sift/catalog";
import type { Listing } from "@rent-sift/rentals";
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

test("stars persist and history tracks price changes in order", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-"));
  const path = join(dir.path, "catalog.sqlite3");
  const record = listing(1, 3600);
  {
    using writer = new Catalog(path);
    using reader = new Catalog(path);
    assert.equal(writer.save([{ ...record, monthlyRent: 3700 }, record], 10), 1);
    reader.star(record.url, true);
    writer.save([record], 20);
    const [previous] = reader.search().items;
    assert.ok(previous);
    const updated = { ...previous, monthlyRent: 3300, firstSeen: 1, starred: 0 };
    writer.save([updated], 30);
    assert.equal(updated.firstSeen, 1);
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

test("opening an incompatible catalog leaves it untouched", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-"));
  const path = join(dir.path, "catalog.sqlite3");
  using db = new DatabaseSync(path);
  db.exec("PRAGMA user_version = 2");
  assert.throws(() => new Catalog(path), /版本不匹配/);
  assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 2);
});

test("filtered summaries exclude unknown rents from price statistics", () => {
  using db = new Catalog(":memory:");
  db.save([
    listing(1, 3800),
    { ...listing(2, 3200), title: "西苑", rentalType: "合租", bedrooms: 2 },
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
  const query = {
    city: "杭州",
    platform: "alpha",
    minRent: 0,
    keyword: "西苑",
    starred: false,
    reduced: false,
  };
  assert.equal(db.analyze(query).metrics.total, 2);
  assert.deepEqual(
    db.snapshots({ ...query, maxRent: 3200 }).map((item) => item.monthlyRent),
    [3200],
  );
  assert.equal(db.search({ ...query, minRent: 3200, maxRent: 3200 }).metrics.total, 1);
  assert.equal(db.search({ platform: "alpha", maxRent: 3200 }).metrics.total, 1);
  assert.equal(db.search({ rentalType: "合租", bedrooms: 2 }).items[0]?.monthlyRent, 3200);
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
  assert.equal(mcp.reserveNavigation("a", 6000, 5000), null);
  assert.throws(() => desktop.confirmResume("a", 89999), /冷却/);
  using reopened = new Catalog(path);
  assert.equal(reopened.reserveNavigation("a", 90000, 5000), null);
  reopened.confirmResume("a", 90000);
  assert.equal(mcp.blockedUntil("a"), 0);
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

test("reports survive upgrades and repricing, link to current favorites and honor removals", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-archive-"));
  const path = join(dir.path, "catalog.sqlite3");
  const first = listing(1, 3300);
  const second = listing(2, 3500);
  {
    using db = new Catalog(path);
    db.save([first, second], 10);
    db.setPreferences({ filters: { city: "杭州" } }, null);
    db.star(first.url, true);
  }
  {
    using old = new DatabaseSync(path);
    old.exec(
      "DROP TABLE brief_terms; DROP TABLE brief_revision; DROP TABLE brief_item; DROP TABLE brief; PRAGMA user_version=3",
    );
  }
  const analysis = {
    title: "先看西苑",
    summary: "第二套更近",
    caveat: "通勤未核实",
    candidates: [second, first].map(({ url }) => ({ url, reason: "近车站", caution: "核实朝向" })),
  };
  assert.throws(() => new Catalog(path, { readOnly: true }), /升级/);
  using db = new Catalog(path);
  const [duplicate] = analysis.candidates;
  assert.ok(duplicate);
  for (const extra of [duplicate, { url: listing(3, 3000).url, reason: "未知" }]) {
    assert.throws(
      () => db.publish({ ...analysis, candidates: [...analysis.candidates, extra] }),
      /重复|不在房源库/,
    );
  }
  assert.equal(db.reports().history.length, 0);
  const id = db.publish(analysis);
  db.save([listing(1, 3000)], 20);
  using other = new Catalog(path);
  const { report } = other.reports();
  assert.ok(report);
  assert.equal(report.id, id);
  assert.deepEqual(
    report.items.map((i) => [i.listing.url, i.rent, i.listing.monthlyRent, i.listing.starred]),
    [
      [second.url, 3500, 3500, 0],
      [first.url, 3300, 3000, 1],
    ],
  );
  assert.equal(other.getPreferences()?.filters.city, "杭州");
  other.remove(second.url);
  const archive = db.reports(id);
  assert.equal(archive.report?.items.length, 1);
  assert.equal(archive.history[0]?.kind, "analysis");
  assert.equal(archive.history[0]?.size, 2);
  other.deleteReport(id);
  assert.equal(db.reports().report, null);
  assert.equal(db.history(first.url).length, 2);
  assert.equal(db.search({ starred: true }).metrics.total, 1);
});

test("daily analyses keep immutable versions, independent reports and capture receipts", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-archive-"));
  const path = join(dir.path, "catalog.sqlite3");
  const item = listing(1, 3100);
  const draft = {
    title: "整租对比",
    summary: "先看一套",
    caveat: "挂牌价",
    candidates: [{ url: item.url, reason: "预算内" }],
  };
  let yesterday: number;
  {
    using old = new Catalog(path);
    old.save([item]);
    yesterday = old.publish(draft);
    using raw = new DatabaseSync(path);
    raw.prepare("UPDATE brief SET created=?").run(new Date().setHours(0, 0, 0, 0) - 1);
    using reader = new Catalog(path, { readOnly: true });
    assert.equal(reader.reports().report?.id, yesterday);
  }
  using db = new Catalog(path);
  const first = db.publish(draft);
  assert.equal(db.reports().history.length, 2);
  const capture = db.saveCapture(new Map([[item.url, { ...item, monthlyRent: 3300 }]]), {
    filters: {},
    pages: [],
    matched: 1,
    duplicates: 0,
    readMs: 0,
  });
  assert.equal(db.reports().report?.id, first);
  assert.throws(() => db.publish({ ...draft, target: capture.reportId }), /找不到/);
  assert.throws(() => db.publish({ ...draft, target: 99999 }), /找不到/);
  const second = db.publish({ ...draft, title: "已复核" });
  const other = db.publish({ ...draft, target: "new" });
  const final = db.publish({ ...draft, target: first, title: "已更新" });
  const archive = db.reports();
  assert.deepEqual(
    archive.history.map((row) => row.id),
    [final, other, capture.reportId, yesterday],
  );
  assert.deepEqual(
    archive.history[0]?.versions.map((row) => row.id),
    [second, first],
  );
  assert.equal(archive.report?.items[0]?.rent, 3300);
  assert.equal(db.reports(first).report?.items[0]?.rent, 3100);
  db.deleteReport(first);
  assert.equal(db.reports().history[0]?.versions[0]?.id, second);
  db.deleteReport(final);
  assert.ok(db.reports().history.some((row) => row.id === second));
  assert.equal(db.search({ reportId: second }).metrics.total, 1);
});

test("publication checks each commute before storing a new version", () => {
  using db = new Catalog(":memory:");
  const homes = [listing(1, 3100), listing(2, 3400)];
  db.save(homes);
  const publish = (terms: {
    station?: string;
    destination?: string;
    transfers?: number;
    meters?: number;
  }) =>
    db.publish({
      title: "通勤",
      summary: "候选",
      caveat: "站距待核",
      candidates: homes.map(({ url }, index) => ({
        url,
        reason: "近地铁",
        terms: index ? terms : {},
      })),
    });
  assert.throws(() => publish({ meters: 0 }), /candidates\[1\]\.terms\.station/);
  assert.throws(
    () => publish({ station: "起点", transfers: 0 }),
    /candidates\[1\]\.terms\.destination/,
  );
  assert.equal(db.reports().history.length, 0);
  publish({ station: "起点", meters: 0 });
  publish({ station: "起点", destination: "终点", transfers: 0 });
  assert.equal(db.reports().history[0]?.versions.length, 1);
});

test("a comparison preserves original charges and cleans up with the candidate", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-terms-"));
  const path = join(dir.path, "catalog.sqlite3");
  const home = listing(1, 3200);
  const terms = { monthlyFee: 100, brokerFee: 0, shortlist: true };
  const analysis = {
    title: "通勤备选",
    summary: "先看一套",
    caveat: "待核",
    candidates: [
      {
        url: home.url,
        reason: "近地铁",
        terms,
      },
    ],
  };
  using db = new Catalog(path);
  db.save([home]);
  const id = db.publish(analysis);
  db.save([{ ...home, monthlyRent: 4000 }]);
  const item = db.reports(id).report?.items[0];
  assert.deepEqual(item?.terms, terms);
  assert.equal(item?.rent, 3200);
  assert.equal(item?.listing.monthlyRent, 4000);
  using raw = new DatabaseSync(path);
  raw.exec(
    "UPDATE brief_terms SET data=json_set(data,'$.question','旧版文案','$.station','旧站','$.rideMinutes',15)",
  );
  raw.exec("PRAGMA user_version=3");
  using upgraded = new Catalog(path);
  assert.equal(raw.prepare("PRAGMA user_version").get()?.user_version, 4);
  assert.equal(
    raw.prepare("SELECT json_type(data,'$.question') AS field FROM brief_terms").get()?.field,
    null,
  );
  using reader = new Catalog(path, { readOnly: true });
  assert.deepEqual(reader.reports(id).report?.items[0]?.terms, {
    ...terms,
    station: "旧站",
    rideMinutes: 15,
  });
  upgraded.remove(home.url);
  assert.equal(raw.prepare("SELECT 1 FROM brief_terms").get(), undefined);
});

test("an interrupted v3 upgrade leaves the version, report and schema intact", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-upgrade-"));
  const path = join(dir.path, "catalog.sqlite3");
  const home = listing(1, 3000);
  {
    using db = new Catalog(path);
    db.save([home]);
    db.publish({
      title: "旧版报告",
      summary: "一套",
      caveat: "待核",
      candidates: [{ url: home.url, reason: "预算内", terms: { deposit: 3000 } }],
    });
  }
  using raw = new DatabaseSync(path);
  raw.exec(`
    PRAGMA user_version=3;
    DROP INDEX by_url;
    UPDATE brief_terms SET data=json_set(data,'$.question','旧版文案');
    CREATE TRIGGER interrupt_upgrade BEFORE UPDATE ON brief_terms
      BEGIN SELECT RAISE(ABORT, 'interrupted'); END;
  `);
  assert.throws(() => new Catalog(path), /interrupted/);
  assert.equal(raw.prepare("PRAGMA user_version").get()?.user_version, 3);
  assert.equal(raw.prepare("SELECT name FROM sqlite_schema WHERE name='by_url'").get(), undefined);
  assert.equal(
    raw.prepare("SELECT data ->> 'question' AS text FROM brief_terms").get()?.text,
    "旧版文案",
  );
});

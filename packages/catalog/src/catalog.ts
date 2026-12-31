import { closeSync, mkdirSync, openSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { type Listing, listingsByUrl, type Preferences, preferences } from "@rent-sift/rentals";

import { readBrief, tables, writeBrief } from "./brief-store.ts";
import type { capture, draft } from "./briefs.ts";
import * as rows from "./report.ts";

export function dataDirectory() {
  const home = homedir();
  const base =
    process.platform === "win32"
      ? process.env.LOCALAPPDATA || join(home, "AppData", "Local")
      : process.platform === "darwin"
        ? join(home, "Library", "Application Support")
        : process.env.XDG_DATA_HOME || join(home, ".local", "share");
  return resolve(process.env.RENT_SIFT_DATA_DIR || join(base, "rent-sift"));
}

type Search = typeof rows.search.infer;

const schemaVersion = 4;
const schema = `
  CREATE TABLE access (
    platform TEXT PRIMARY KEY,
    nextOpen INTEGER NOT NULL DEFAULT 0,
    blockedUntil INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE listing (
    url TEXT PRIMARY KEY, platform TEXT NOT NULL, city TEXT NOT NULL,
    title TEXT NOT NULL, details TEXT NOT NULL,
    monthlyRent REAL CHECK (monthlyRent > 0),
    firstSeen INTEGER NOT NULL, lastSeen INTEGER NOT NULL,
    starred INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0, 1)),
    rentalType TEXT CHECK (rentalType IN ('整租', '合租')),
    bedrooms INTEGER CHECK (bedrooms > 0)
  ) STRICT;
  CREATE INDEX recent ON listing(lastSeen DESC, url);
  CREATE TABLE price (
    id INTEGER PRIMARY KEY, url TEXT NOT NULL REFERENCES listing(url) ON DELETE CASCADE,
    seen INTEGER NOT NULL, rent REAL
  ) STRICT;
  CREATE INDEX by_listing ON price(url, id DESC);
  CREATE TRIGGER first_price AFTER INSERT ON listing BEGIN
    INSERT INTO price(url, seen, rent) VALUES (NEW.url, NEW.lastSeen, NEW.monthlyRent);
  END;
  CREATE TRIGGER price_change AFTER UPDATE OF monthlyRent ON listing
    WHEN OLD.monthlyRent IS NOT NEW.monthlyRent BEGIN
      INSERT INTO price(url, seen, rent) VALUES (NEW.url, NEW.lastSeen, NEW.monthlyRent);
    END;
  CREATE VIEW current_listing AS
    SELECT listing.*, (SELECT rent FROM price WHERE url = listing.url AND rent IS NOT NULL
      ORDER BY id DESC LIMIT 1 OFFSET 1) AS previousRent FROM listing;
  CREATE TABLE preferences (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL CHECK (json_valid(data))
  ) STRICT;
`;

const orders = {
  recent: "lastSeen DESC, url",
  low: "monthlyRent ASC NULLS LAST, lastSeen DESC, url",
  high: "monthlyRent DESC NULLS LAST, lastSeen DESC, url",
} satisfies Record<NonNullable<Search["order"]>, string>;
const insertListing = `
  INSERT INTO listing(url, platform, city, title, details, monthlyRent, rentalType, bedrooms, firstSeen, lastSeen)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(url) DO`;

function listingValues(item: Listing, seen: number) {
  return [
    item.url,
    item.platform,
    item.city,
    item.title,
    item.details,
    item.monthlyRent,
    item.rentalType,
    item.bedrooms,
    seen,
    seen,
  ];
}

const pageSize = 20;
const timeout = 5000;
const sqliteBusy = 5;
const sleep = new Int32Array(new SharedArrayBuffer(4));

export class Catalog {
  readonly #db: DatabaseSync;

  constructor(path = join(dataDirectory(), "rentals.sqlite3"), { readOnly = false } = {}) {
    const memory = path === ":memory:" || (readOnly && !statSync(path, { throwIfNoEntry: false }));
    if (!memory && !readOnly) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      closeSync(openSync(path, "a", 0o600));
    }
    this.#db = new DatabaseSync(memory ? ":memory:" : path, {
      timeout,
      readOnly: readOnly && !memory,
    });
    try {
      this.#initialize(readOnly && !memory);
      if (readOnly && memory) this.#db.exec("PRAGMA query_only=ON");
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  #version() {
    const version = this.#db.prepare("PRAGMA user_version").get()?.user_version;
    if (version !== 0 && version !== 3 && version !== schemaVersion)
      throw new Error("房源库版本不匹配，请使用相应版本的 Rent Sift。");
    return version;
  }

  #initialize(readOnly: boolean) {
    const deadline = performance.now() + timeout;
    // SQLite can skip the busy handler when two processes initialize WAL together.
    for (;;) {
      const current = this.#version();
      if (current === schemaVersion) return;
      if (readOnly && current === 3) throw new Error("请先备份房源库并打开新版桌面端完成升级。");
      if (!readOnly) {
        try {
          this.#db.exec("PRAGMA journal_mode=WAL");
          this.#transaction("BEGIN IMMEDIATE", () => {
            const version = this.#version();
            if (version === schemaVersion) return;
            if (version === 0) this.#db.exec(schema);
            this.#db.exec(tables);
            if (version === 3)
              this.#db.exec(`UPDATE brief_terms SET data=json_remove(data, '$.question')
                WHERE json_type(data, '$.question') IS NOT NULL`);
            this.#db.exec(`PRAGMA user_version = ${schemaVersion}`);
          });
          return;
        } catch (error) {
          if (!(error instanceof Error && "errcode" in error && error.errcode === sqliteBusy))
            throw error;
        }
      }
      if (performance.now() >= deadline) throw new Error("房源库正在初始化，请稍后再试。");
      Atomics.wait(sleep, 0, 0, 15);
    }
  }

  #transaction<T>(begin: "BEGIN" | "BEGIN IMMEDIATE", run: () => T): T {
    this.#db.exec(begin);
    try {
      const result = run();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  getPreferences(): Preferences | null {
    const row = this.#db.prepare("SELECT data FROM preferences WHERE id = 1").get();
    return row ? preferences.assert(JSON.parse(String(row.data))) : null;
  }

  setPreferences(value: Preferences | null, expected: Preferences | null) {
    this.#transaction("BEGIN IMMEDIATE", () => {
      if (!isDeepStrictEqual(this.getPreferences(), expected))
        throw new Error("其他窗口已修改偏好，请重新读取并核对后再保存。");
      if (value === null) {
        this.#db.exec("DELETE FROM preferences");
        return;
      }
      this.#db
        .prepare(`INSERT INTO preferences(id, data) VALUES (1, ?)
        ON CONFLICT(id) DO UPDATE SET data=excluded.data`)
        .run(JSON.stringify(value));
    });
  }

  // A nonzero deadline stays paused until the user confirms, even across restarts.
  blockedUntil(platform: string) {
    const row = this.#db
      .prepare("SELECT blockedUntil FROM access WHERE platform = ?")
      .get(platform);
    return Number(row?.blockedUntil ?? 0);
  }

  pause(platform: string, until: number) {
    this.#db
      .prepare(`INSERT INTO access(platform, blockedUntil) VALUES (?, ?)
      ON CONFLICT(platform) DO UPDATE SET blockedUntil=max(blockedUntil, excluded.blockedUntil)`)
      .run(platform, until);
  }

  confirmResume(platform: string, now: number) {
    const result = this.#db
      .prepare(`UPDATE access SET blockedUntil=0
      WHERE platform=? AND blockedUntil > 0 AND blockedUntil <= ?`)
      .run(platform, now);
    if (!result.changes) throw new Error("平台未暂停或仍在冷却中，请检查状态。");
  }

  reserveNavigation(platform: string, now: number, interval: number) {
    return this.#transaction("BEGIN IMMEDIATE", () => {
      const state = this.#db
        .prepare("SELECT nextOpen, blockedUntil FROM access WHERE platform = ?")
        .get(platform);
      if (state?.blockedUntil) return null;
      const wait = Number(state?.nextOpen ?? 0) - now;
      if (wait > 0) return wait;
      this.#db
        .prepare(`INSERT INTO access(platform, nextOpen) VALUES (?, ?)
        ON CONFLICT(platform) DO UPDATE SET nextOpen=excluded.nextOpen`)
        .run(platform, now + interval);
      return 0;
    });
  }

  save(listings: Listing[], seen = Date.now()) {
    const batch = listingsByUrl(listings);
    return this.#transaction("BEGIN IMMEDIATE", () => this.#upsert(batch, seen).length);
  }

  #upsert(batch: ReadonlyMap<string, Listing>, seen: number) {
    const upsert = this.#db.prepare(`
        ${insertListing} UPDATE SET city=excluded.city, title=excluded.title, details=excluded.details,
          rentalType=excluded.rentalType, bedrooms=excluded.bedrooms,
          monthlyRent=excluded.monthlyRent, lastSeen=excluded.lastSeen
        WHERE excluded.lastSeen >= listing.lastSeen`);
    const saved: Listing[] = [];
    for (const item of batch.values()) {
      if (upsert.run(...listingValues(item, seen)).changes) saved.push(item);
    }
    return saved;
  }

  #countNew(batch: ReadonlyMap<string, Listing>) {
    const existing = this.#db
      .prepare("SELECT count(*) AS n FROM json_each(?) WHERE value IN (SELECT url FROM listing)")
      .get(JSON.stringify([...batch.keys()]));
    if (typeof existing?.n !== "number") throw new Error("无法统计房源库中的重复房源。");
    return batch.size - existing.n;
  }

  saveCapture(batch: ReadonlyMap<string, Listing>, stats: typeof capture.infer) {
    return this.#transaction("BEGIN IMMEDIATE", () => {
      const added = this.#countNew(batch);
      const entries = this.#upsert(batch, Date.now());
      const saved = entries.length;
      const title = [
        stats.filters.city,
        stats.filters.rentalType,
        stats.filters.bedrooms && `${stats.filters.bedrooms} 居室`,
        "列表采集",
      ]
        .filter(Boolean)
        .join(" · ");
      const reportId = writeBrief(this.#db, {
        title,
        summary: `新增 ${added} 套，更新 ${saved - added} 套。`,
        caveat: "看房时间和入住时间需分别核实。",
        candidates: entries.map(({ url }) => ({ url })),
        capture: { ...stats, saved, added },
      });
      return { reportId, saved, added };
    });
  }

  publish(input: typeof draft.infer) {
    for (const [index, { terms }] of input.candidates.entries()) {
      if (!terms) continue;
      const { station, destination, route, transfers, rideMinutes, meters } = terms;
      if (meters !== undefined && !station?.trim())
        throw new Error(`第 ${index + 1} 套房源的挂牌站距缺少对应上车站。`);
      if (
        (route !== undefined || transfers !== undefined || rideMinutes !== undefined) &&
        (!station?.trim() || !destination?.trim())
      )
        throw new Error(
          `第 ${index + 1} 套房源的线路、换乘或乘车时间需注明上车站 station 和目的地 destination。`,
        );
    }
    return this.#transaction("BEGIN IMMEDIATE", () => writeBrief(this.#db, input));
  }

  reports(id?: number, follow = false) {
    return this.#transaction("BEGIN", () => readBrief(this.#db, id, follow));
  }

  deleteReport(id: number) {
    this.#db.prepare("DELETE FROM brief WHERE id=?").run(id);
  }

  hasListing(url: string, platform: string) {
    return !!this.#db
      .prepare("SELECT 1 FROM listing WHERE url=? AND platform=?")
      .get(url, platform);
  }

  star(url: string, starred: boolean) {
    this.#db.prepare("UPDATE listing SET starred = ? WHERE url = ?").run(Number(starred), url);
  }

  remove(url: string) {
    this.#db.prepare("DELETE FROM listing WHERE url = ?").run(url);
  }

  history(url: string): rows.History {
    return rows.prices.assert(
      this.#db.prepare("SELECT seen, rent FROM price WHERE url = ? ORDER BY id").all(url),
    );
  }

  #selection(query: Search) {
    const conditions: string[] = [];
    const values: (number | string)[] = [];
    for (const key of ["city", "platform", "rentalType", "bedrooms"] as const) {
      const value = query[key];
      if (value === undefined) continue;
      conditions.push(`${key} = ?`);
      values.push(value);
    }
    if (query.keyword) {
      conditions.push("(instr(title, ?) OR instr(details, ?))");
      values.push(query.keyword, query.keyword);
    }
    if (query.minRent !== undefined) {
      conditions.push("monthlyRent >= ?");
      values.push(query.minRent);
    }
    if (query.maxRent !== undefined) {
      conditions.push("monthlyRent <= ?");
      values.push(query.maxRent);
    }
    if (query.reportId !== undefined) {
      conditions.push("url IN (SELECT url FROM brief_item WHERE briefId = ?)");
      values.push(query.reportId);
    }
    if (query.starred) conditions.push("starred = 1");
    if (query.reduced) conditions.push("monthlyRent < previousRent");
    const from = `FROM current_listing${conditions.length ? ` WHERE ${conditions.join(" AND ")}` : ""}`;
    return { from, values };
  }

  snapshots(query: Search) {
    const { from, values } = this.#selection(query);
    const rowsToShare = this.#db
      .prepare(`
      SELECT url, platform, city, title, details, monthlyRent, rentalType, bedrooms, lastSeen
      ${from} ORDER BY ${orders[query.order ?? "recent"]}`)
      .all(...values);
    return rows.snapshot.array().assert(rowsToShare);
  }

  importSnapshots(batch: ReadonlyMap<string, typeof rows.snapshot.infer>, preview: boolean) {
    if (preview) return this.#countNew(batch);
    return this.#transaction("BEGIN IMMEDIATE", () => {
      const insert = this.#db.prepare(`${insertListing} NOTHING`);
      let added = 0;
      for (const item of batch.values()) {
        if (insert.run(...listingValues(item, item.lastSeen)).changes) added++;
      }
      return added;
    });
  }

  #summary(query: Search) {
    const { from, values } = this.#selection(query);
    const metrics = rows.metrics.assert(
      this.#db
        .prepare(`SELECT count(*) total, count(DISTINCT city) cityCount, count(monthlyRent) priced,
        median(monthlyRent) median, min(monthlyRent) lowest, max(monthlyRent) highest,
        count(*) FILTER (WHERE monthlyRent < previousRent) reductions,
        max(lastSeen) latest ${from}`)
        .get(...values),
    );
    const sources = rows.sources.assert(
      this.#db
        .prepare(`SELECT platform, count(*) total, median(monthlyRent) median
        ${from} GROUP BY platform ORDER BY total DESC, platform`)
        .all(...values),
    );
    const spread = (metrics.highest ?? 0) - (metrics.lowest ?? 0);
    const step = Math.max(500, Math.ceil(spread / 5000) * 500);
    const buckets = rows.buckets.assert(
      this.#db
        .prepare(`SELECT CAST(monthlyRent / ? AS INTEGER) * ? AS start,
        count(*) total ${from} GROUP BY start HAVING start IS NOT NULL ORDER BY start`)
        .all(step, step, ...values),
    );
    return { from, values, stats: { metrics, sources, buckets, step } };
  }

  analyze(query: Search = {}) {
    return this.#transaction("BEGIN", () => {
      const { from, values, stats } = this.#summary(query);
      const cities = this.#db
        .prepare(`SELECT DISTINCT city ${from} ORDER BY city`)
        .all(...values)
        .map((row) => String(row.city));
      return { ...stats, cities };
    });
  }

  search(query: Search = {}): rows.Report {
    return this.#transaction("BEGIN", () => {
      const { from, values, stats } = this.#summary(query);
      const pageCount = Math.max(1, Math.ceil(stats.metrics.total / pageSize));
      const page = Math.min(pageCount, query.page ?? 1);
      const items = rows.listings.assert(
        this.#db
          .prepare(`SELECT * ${from} ORDER BY ${orders[query.order ?? "recent"]}
        LIMIT ? OFFSET ?`)
          .all(...values, pageSize, (page - 1) * pageSize),
      );
      const cities = this.#db
        .prepare("SELECT DISTINCT city FROM listing ORDER BY city")
        .all()
        .map((row) => String(row.city));
      const platforms = this.#db
        .prepare("SELECT DISTINCT platform FROM listing ORDER BY platform")
        .all()
        .map((row) => String(row.platform));
      return { ...stats, items, cities, platforms, page, pageCount };
    });
  }

  [Symbol.dispose]() {
    this.#db.close();
  }
}

import { closeSync, mkdirSync, openSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  type Filters,
  type Listing,
  type Preferences,
  preferences,
  uniqueListings,
} from "@rent-sift/rentals";
import { bedroomCount, rentalType } from "@rent-sift/rentals/text";

import * as rows from "./report.ts";

function catalogPath() {
  const home = homedir();
  const base =
    process.platform === "win32"
      ? process.env.LOCALAPPDATA || join(home, "AppData", "Local")
      : process.platform === "darwin"
        ? join(home, "Library", "Application Support")
        : process.env.XDG_DATA_HOME || join(home, ".local", "share");
  return resolve(process.env.RENT_SIFT_DATA_DIR || join(base, "rent-sift"), "rentals.sqlite3");
}

type Search = Filters & {
  platform?: string | undefined;
  starred?: boolean | undefined;
  reduced?: boolean | undefined;
  order?: "recent" | "low" | "high" | undefined;
  page?: number | undefined;
};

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
    starred INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0, 1))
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
`;

const preferencesSchema = `
  CREATE TABLE preferences (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL CHECK (json_valid(data))
  ) STRICT;
`;

const schemaVersion = 3;
const layoutSchema = `
  ALTER TABLE listing ADD COLUMN rentalType TEXT CHECK (rentalType IN ('整租', '合租'));
  ALTER TABLE listing ADD COLUMN bedrooms INTEGER CHECK (bedrooms > 0);
  PRAGMA user_version = ${schemaVersion};
`;

const orders = {
  recent: "lastSeen DESC, url",
  low: "monthlyRent ASC NULLS LAST, lastSeen DESC, url",
  high: "monthlyRent DESC NULLS LAST, lastSeen DESC, url",
};
const pageSize = 20;
const timeout = 5000;
const sqliteBusy = 5;
const sleep = new Int32Array(new SharedArrayBuffer(4));

export class Catalog {
  readonly #db: DatabaseSync;

  constructor(path = catalogPath(), { readOnly = false } = {}) {
    const memory = path === ":memory:" || (readOnly && !statSync(path, { throwIfNoEntry: false }));
    if (!memory && !readOnly) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      closeSync(openSync(path, "a", 0o600));
    }
    this.#db = new DatabaseSync(memory ? ":memory:" : path, {
      timeout,
      enableForeignKeyConstraints: true,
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
    const version = Number(this.#db.prepare("PRAGMA user_version").get()?.user_version);
    if (!Number.isInteger(version) || version < 0 || version > schemaVersion)
      throw new Error("房源库版本不匹配，请使用相应版本的 Rent Sift。");
    return version;
  }

  #legacyLayout() {
    this.#db.function("rental_type", { deterministic: true }, (text) => rentalType(String(text)));
    this.#db.function("bedrooms", { deterministic: true }, (text) => bedroomCount(String(text)));
  }

  #initialize(readOnly: boolean) {
    const deadline = performance.now() + timeout;
    // Two brand-new processes can both see an empty file. SQLite may skip its busy
    // handler when upgrading the journal lock. Only retry the local initialization.
    while (true) {
      const current = this.#version();
      if (current === schemaVersion) return;
      if (readOnly && current !== 0) return this.#legacyLayout();
      if (!readOnly) {
        try {
          this.#db.exec("PRAGMA journal_mode=WAL");
          this.#transaction("BEGIN IMMEDIATE", () => {
            const version = this.#version();
            if (version === schemaVersion) return;
            if (version === 0) this.#db.exec(schema);
            if (version < 2) this.#db.exec(preferencesSchema);
            this.#db.exec(layoutSchema);
            if (version !== 0) {
              this.#legacyLayout();
              this.#db.exec(`UPDATE listing SET rentalType=rental_type(title || ' ' || details),
                bedrooms=bedrooms(title || ' ' || details)`);
            }
          });
          continue;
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
    // A read-only client can open a catalog before the first writer upgrades it.
    if (this.#version() === 1) return null;
    const row = this.#db.prepare("SELECT data FROM preferences WHERE id = 1").get();
    return row ? preferences.assert(JSON.parse(String(row.data))) : null;
  }

  setPreferences(value: Preferences | null) {
    if (value === null) {
      this.#db.exec("DELETE FROM preferences");
      return;
    }
    this.#db
      .prepare(`INSERT INTO preferences(id, data) VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data`)
      .run(JSON.stringify(preferences.assert(value)));
  }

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

  // Reserve atomically across desktop windows and MCP processes before navigating.
  reserveNavigation(platform: string, now: number, interval: number) {
    return this.#transaction("BEGIN IMMEDIATE", () => {
      const state = this.#db
        .prepare("SELECT max(nextOpen, blockedUntil) AS until FROM access WHERE platform = ?")
        .get(platform);
      const wait = Number(state?.until ?? 0) - now;
      if (wait > 0) return wait;
      this.#db
        .prepare(`INSERT INTO access(platform, nextOpen) VALUES (?, ?)
        ON CONFLICT(platform) DO UPDATE SET nextOpen=excluded.nextOpen`)
        .run(platform, now + interval);
      return 0;
    });
  }

  save(listings: Listing[], seen = Date.now()) {
    const unique = uniqueListings(listings);
    if (!unique.length) return 0;
    return this.#transaction("BEGIN IMMEDIATE", () => {
      const upsert = this.#db.prepare(`
        INSERT INTO listing(url, platform, city, title, details, monthlyRent, rentalType, bedrooms, firstSeen, lastSeen)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(url) DO UPDATE SET city=excluded.city, title=excluded.title, details=excluded.details,
          rentalType=excluded.rentalType, bedrooms=excluded.bedrooms,
          monthlyRent=excluded.monthlyRent, lastSeen=excluded.lastSeen
        WHERE excluded.lastSeen >= listing.lastSeen`);
      let saved = 0;
      for (const item of unique) {
        saved += Number(
          upsert.run(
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
          ).changes,
        );
      }
      return saved;
    });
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

  #summary(query: Search) {
    const conditions: string[] = [];
    const values: (number | string)[] = [];
    if (query.city) {
      conditions.push("city = ?");
      values.push(query.city);
    }
    if (query.platform) {
      conditions.push("platform = ?");
      values.push(query.platform);
    }
    if (query.rentalType) {
      conditions.push("rentalType = ?");
      values.push(query.rentalType);
    }
    if (query.bedrooms !== undefined) {
      conditions.push("bedrooms = ?");
      values.push(query.bedrooms);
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
    if (query.starred) conditions.push("starred = 1");
    if (query.reduced) conditions.push("monthlyRent < previousRent");
    // An older database may be opened read-only before the first writer upgrades it.
    const source =
      this.#version() === schemaVersion
        ? "current_listing"
        : `(SELECT *, rental_type(title || ' ' || details) AS rentalType,
           bedrooms(title || ' ' || details) AS bedrooms FROM current_listing)`;
    const from = `FROM ${source} ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}`;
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
    // Keep the chart, counts and current page on the same snapshot while MCP writes.
    return this.#transaction("BEGIN", () => {
      const { from, values, stats } = this.#summary(query);
      const pageCount = Math.max(1, Math.ceil(stats.metrics.total / pageSize));
      const page = Math.min(pageCount, Math.max(1, query.page ?? 1));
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
      return { ...stats, items, cities, page, pageCount };
    });
  }

  [Symbol.dispose]() {
    this.#db.close();
  }
}

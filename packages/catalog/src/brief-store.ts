import type { DatabaseSync } from "node:sqlite";

import { annotation, type Archive, content, type draft, heading, receipt } from "./briefs.ts";
import { savedListing } from "./report.ts";

// Additive to the v3 catalog so a running desktop and a newly started MCP can share it.
export const tables = `
  CREATE TABLE IF NOT EXISTS brief (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL,
    title TEXT NOT NULL, summary TEXT NOT NULL, caveat TEXT NOT NULL,
    size INTEGER NOT NULL, capture TEXT CHECK (json_valid(capture))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS brief_item (
    briefId INTEGER NOT NULL REFERENCES brief(id) ON DELETE CASCADE,
    url TEXT NOT NULL REFERENCES listing(url) ON DELETE CASCADE,
    position INTEGER NOT NULL, rent REAL, reason TEXT, caution TEXT,
    PRIMARY KEY(briefId, url)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS by_url ON brief_item(url);
  CREATE TABLE IF NOT EXISTS brief_revision (
    briefId INTEGER PRIMARY KEY REFERENCES brief(id) ON DELETE CASCADE,
    series INTEGER NOT NULL
  ) STRICT;
`;

export function hasRevisions(db: DatabaseSync) {
  return !!db
    .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='brief_revision'")
    .get();
}

export function publishBrief(db: DatabaseSync, input: typeof draft.infer) {
  const { target } = input;
  if (target === "new") return writeBrief(db, input);
  const day = new Date();
  const lookup =
    target !== undefined
      ? { where: "b.id=?", args: [target] }
      : {
          where: "b.created>=? AND b.created<?",
          args: [day.setHours(0, 0, 0, 0), day.setHours(24, 0, 0, 0)],
        };
  const previous = db
    .prepare(`SELECT COALESCE(r.series,b.id) AS series
    FROM brief b LEFT JOIN brief_revision r ON r.briefId=b.id
    WHERE b.capture IS NULL AND ${lookup.where}
    ORDER BY b.id DESC LIMIT 1`)
    .get(...lookup.args);
  if (target !== undefined && !previous) throw new Error("找不到要更新的找房分析。");
  const id = writeBrief(db, input);
  // AUTOINCREMENT keeps the series key unique even if its first snapshot is deleted.
  if (previous)
    db.prepare("INSERT INTO brief_revision(briefId,series) VALUES (?,?)").run(id, previous.series!);
  return id;
}

export function writeBrief(
  db: DatabaseSync,
  {
    title,
    summary,
    caveat,
    candidates,
  }: {
    title: string;
    summary: string;
    caveat: string;
    candidates: Iterable<{ url: string; reason?: string; caution?: string }>;
  },
  stats?: typeof receipt.infer,
) {
  const entries = [...candidates];
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO brief(created,title,summary,caveat,size,capture)
    VALUES (?,?,?,?,?,?)`)
    .run(Date.now(), title, summary, caveat, entries.length, stats ? JSON.stringify(stats) : null);
  // Keep the recommendation order and quoted rent independent of future catalog updates.
  const { changes } = db
    .prepare(`INSERT OR IGNORE INTO brief_item(briefId,url,position,rent,reason,caution)
    SELECT ?, l.url, e.key, l.monthlyRent, e.value ->> 'reason', e.value ->> 'caution'
    FROM json_each(?) e JOIN listing l ON l.url = e.value ->> 'url'`)
    .run(
      lastInsertRowid,
      JSON.stringify(entries.map(({ url, reason, caution }) => ({ url, reason, caution }))),
    );
  if (changes !== entries.length) throw new Error("报告中有重复链接或房源不在房源库中。");
  return Number(lastInsertRowid);
}

export function readBrief(db: DatabaseSync, id?: number): Archive {
  const linked = hasRevisions(db);
  const snapshots = heading.array().assert(
    db
      .prepare(`SELECT id,title,created,size,${linked ? "COALESCE(r.series,b.id)" : "b.id"} AS series,
      CASE WHEN capture IS NULL THEN 'analysis' ELSE 'capture' END AS kind
      FROM brief b ${linked ? "LEFT JOIN brief_revision r ON r.briefId=b.id" : ""} ORDER BY id DESC`)
      .all(),
  );
  const groups = new Map<number, Archive["history"][number]>();
  for (const row of snapshots) {
    const latest = groups.get(row.series);
    if (latest) latest.versions.push(row);
    else groups.set(row.series, { ...row, versions: [] });
  }
  const history = [...groups.values()];
  const current =
    snapshots.find((row) => row.id === id) ??
    snapshots.find((row) => row.kind === "analysis") ??
    snapshots[0];
  if (!current) return { history, report: null };
  const {
    summary,
    caveat,
    capture: raw,
  } = content.assert(
    db.prepare("SELECT summary,caveat,capture FROM brief WHERE id=?").get(current.id),
  );
  const items = db
    .prepare(`SELECT l.*,i.rent,i.reason,i.caution FROM brief_item i
      JOIN current_listing l ON l.url=i.url WHERE i.briefId=? ORDER BY i.position`)
    .all(current.id)
    .map(({ rent, reason, caution, ...row }) => ({
      ...annotation.assert({ rent, reason, caution }),
      listing: savedListing.assert(row),
    }));
  return {
    history,
    report: {
      ...current,
      summary,
      caveat,
      capture: raw ? receipt.assert(JSON.parse(raw)) : null,
      items,
    },
  };
}

import type { DatabaseSync } from "node:sqlite";

import {
  annotation,
  type Archive,
  content,
  type draft,
  heading,
  receipt,
  terms,
} from "./briefs.ts";
import { savedListing } from "./report.ts";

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
  CREATE TABLE IF NOT EXISTS brief_terms (
    briefId INTEGER NOT NULL, url TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)),
    PRIMARY KEY(briefId, url),
    FOREIGN KEY(briefId, url) REFERENCES brief_item(briefId, url) ON DELETE CASCADE
  ) STRICT;
  CREATE TABLE IF NOT EXISTS brief_revision (
    briefId INTEGER PRIMARY KEY REFERENCES brief(id) ON DELETE CASCADE,
    series INTEGER NOT NULL
  ) STRICT;
`;

type Analysis = typeof draft.infer;
type Capture = Pick<Analysis, "title" | "summary" | "caveat"> & {
  candidates: { url: string }[];
  capture: typeof receipt.infer;
};

export function writeBrief(db: DatabaseSync, input: Analysis | Capture) {
  const { title, summary, caveat, candidates } = input;
  const isCapture = "capture" in input;
  const created = Date.now();
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO brief(created,title,summary,caveat,size,capture)
    VALUES (?,?,?,?,?,?)`)
    .run(
      created,
      title,
      summary,
      caveat,
      candidates.length,
      isCapture ? JSON.stringify(input.capture) : null,
    );
  const rows = JSON.stringify(candidates);
  const { changes } = db
    .prepare(`INSERT OR IGNORE INTO brief_item(briefId,url,position,rent,reason,caution)
    SELECT ?, l.url, e.key, l.monthlyRent, e.value ->> 'reason', e.value ->> 'caution'
    FROM json_each(?) e JOIN listing l ON l.url = e.value ->> 'url'`)
    .run(lastInsertRowid, rows);
  if (changes !== candidates.length) throw new Error("报告中有重复链接或房源不在房源库中。");
  const id = Number(lastInsertRowid);
  if (isCapture) return id;
  db.prepare(`INSERT INTO brief_terms(briefId,url,data)
    SELECT ?,value ->> 'url',value -> 'terms' FROM json_each(?)
    WHERE json_type(value,'$.terms')='object'`).run(id, rows);
  if (input.target === "new") return id;

  // AUTOINCREMENT keeps the series key unique if the first snapshot is deleted.
  const { target } = input;
  const match =
    target === undefined
      ? "date(b.created/1000,'unixepoch','localtime')=date(?/1000,'unixepoch','localtime')"
      : "b.id=?";
  const linked = db
    .prepare(`INSERT INTO brief_revision(briefId,series)
    SELECT ?,COALESCE(r.series,b.id) FROM brief b LEFT JOIN brief_revision r ON r.briefId=b.id
    WHERE b.id < ? AND b.capture IS NULL AND ${match}
    ORDER BY b.id DESC LIMIT 1`)
    .run(id, id, target ?? created);
  if (target !== undefined && !linked.changes) throw new Error("找不到要更新的找房分析。");
  return id;
}

export function readBrief(db: DatabaseSync, id: number | undefined, follow: boolean): Archive {
  const snapshots = heading.array().assert(
    db
      .prepare(`SELECT id,title,created,size,COALESCE(r.series,b.id) AS series,
      CASE WHEN capture IS NULL THEN 'analysis' ELSE 'capture' END AS kind
      FROM brief b LEFT JOIN brief_revision r ON r.briefId=b.id ORDER BY id DESC`)
      .all(),
  );
  const groups = new Map<number, Archive["history"][number]>();
  for (const row of snapshots) {
    const latest = groups.get(row.series);
    if (latest) latest.versions.push(row);
    else groups.set(row.series, { ...row, versions: [] });
  }
  const history = [...groups.values()];
  const selected =
    id === undefined
      ? (snapshots.find((row) => row.kind === "analysis") ?? snapshots[0])
      : snapshots.find((row) => row.id === id);
  if (!selected) return { history, report: null };
  const current = follow ? snapshots.find((entry) => entry.series === selected.series) : selected;
  if (!current) throw new Error("找不到报告的最新版本。");
  const {
    summary,
    caveat,
    capture: raw,
  } = content.assert(
    db.prepare("SELECT summary,caveat,capture FROM brief WHERE id=?").get(current.id),
  );
  const items = db
    .prepare(`SELECT l.*,i.rent,i.reason,i.caution,t.data AS terms FROM brief_item i
      LEFT JOIN brief_terms t USING (briefId,url)
      JOIN current_listing l ON l.url=i.url WHERE i.briefId=? ORDER BY i.position`)
    .all(current.id)
    .map(({ rent, reason, caution, terms: rawTerms, ...row }) => ({
      ...annotation.assert({ rent, reason, caution }),
      ...(typeof rawTerms === "string" ? { terms: terms.assert(JSON.parse(rawTerms)) } : {}),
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

import type { DatabaseSync } from "node:sqlite";

import { annotation, type Archive, content, heading, receipt } from "./briefs.ts";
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
`;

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
  const history = heading.array().assert(
    db
      .prepare(`SELECT id,title,created,size,
      CASE WHEN capture IS NULL THEN 'analysis' ELSE 'capture' END AS kind
      FROM brief ORDER BY id DESC`)
      .all(),
  );
  const current = history.find((row) => row.id === id) ?? history[0];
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

import type { Catalog } from "@rent-sift/catalog";
import { type search, snapshot } from "@rent-sift/catalog/report";
import { savedDetail } from "@rent-sift/platforms";
import { checkShareSize, shareFormat } from "@rent-sift/rentals/share";
import { type } from "arktype";

const limit = 5000;
const envelope = type({
  "+": "reject",
  format: type.unit(shareFormat.format),
  version: type.unit(shareFormat.version),
  listings: "unknown[]",
});

function checkListing(item: typeof snapshot.infer, index: number) {
  const source = savedDetail(item.url);
  if (!source || source.site.id !== item.platform || source.site.city(source.url) !== item.city)
    throw new Error(`第 ${index + 1} 套房源的详情链接、平台或城市不匹配。`);
  if (
    !item.title.trim() ||
    !item.title.isWellFormed() ||
    !item.details.isWellFormed() ||
    item.title.includes("\0") ||
    item.details.includes("\0") ||
    (item.monthlyRent !== null && item.monthlyRent > Number.MAX_SAFE_INTEGER) ||
    item.lastSeen < 0 ||
    item.lastSeen > Date.now()
  )
    throw new Error(`第 ${index + 1} 套房源的文字、月租或采集时间无效。`);
}

export function exportListings(db: Catalog, query: typeof search.infer) {
  const items = db.snapshots(query, limit);
  items.forEach(checkListing);
  return items;
}

export function importListings(db: Catalog, text: string, preview: boolean) {
  checkShareSize(Buffer.byteLength(text));
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("无法读取 JSON，请选择 Rent Sift 导出的房源文件。");
  }
  if (!envelope.allows(data))
    throw new Error("不支持此文件格式或版本，请选择 Rent Sift 导出的房源文件。");
  const { listings } = data;
  if (!listings.length || listings.length > limit)
    throw new Error(`每个文件应包含 1 至 ${limit} 套房源。`);
  const unique = new Map<string, typeof snapshot.infer>();
  for (const [index, item] of listings.entries()) {
    if (!snapshot.allows(item)) throw new Error(`第 ${index + 1} 套房源的字段无效。`);
    checkListing(item, index);
    if (!unique.has(item.url)) unique.set(item.url, item);
  }
  const added = db.importSnapshots(unique, preview);
  return { added, skipped: listings.length - added, sample: unique.values().take(3).toArray() };
}

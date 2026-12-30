import type { Catalog } from "@rent-sift/catalog";
import { snapshot } from "@rent-sift/catalog/report";
import { savedDetail } from "@rent-sift/platforms";
import { checkShareSize, shareFormat } from "@rent-sift/rentals/share";
import { type } from "arktype";

const envelope = type({
  "+": "reject",
  format: type.unit(shareFormat.format),
  version: type.unit(shareFormat.version),
  listings: "unknown[] > 0",
});

const sharedListing = snapshot.narrow((item) => {
  const source = savedDetail(item.url);
  return (
    source?.site.id === item.platform &&
    source.site.city(source.url) === item.city &&
    item.title.trim().length > 0 &&
    [item.title, item.details].every((text) => text.isWellFormed() && !text.includes("\0")) &&
    (item.monthlyRent === null || item.monthlyRent <= Number.MAX_SAFE_INTEGER) &&
    item.lastSeen >= 0 &&
    item.lastSeen <= Date.now()
  );
});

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
  const unique = new Map<string, typeof snapshot.infer>();
  for (const [index, item] of listings.entries()) {
    if (!sharedListing.allows(item)) throw new Error(`第 ${index + 1} 套房源的链接或字段无效。`);
    if (!unique.has(item.url)) unique.set(item.url, item);
  }
  const added = db.importSnapshots(unique, preview);
  return { added, skipped: listings.length - added, sample: unique.values().take(3).toArray() };
}

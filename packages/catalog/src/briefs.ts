import { count, filters, listing, positiveInt } from "@rent-sift/rentals";
import { type } from "arktype";

import { savedListing } from "./report.ts";

const text = type(/\S/);
const amount = type("number >= 0");
const terms = type({
  "+": "reject",
  "monthlyFee?": amount.describe("固定月费"),
  "brokerFee?": amount.describe("一次性中介费"),
  "deposit?": amount.describe("押金"),
  "paymentMonths?": positiveInt.describe("首期月数"),
  "area?": "number > 0",
  "floor?": text.describe("楼层与电梯"),
  "available?": text.describe("挂牌入住日或随时入住"),
  "station?": text.describe("上车站全名"),
  "destination?": text.describe("到达站或目的地"),
  "meters?": count.describe("挂牌站距（米），未必是步行距离"),
  "route?": text.describe("线路或换乘方案"),
  "transfers?": count,
  "rideMinutes?": count.describe("车内分钟数，不含步行和等车，注明估算依据"),
  "shortlist?": type.boolean.describe("优先约看"),
});
const submittedTerms = terms
  .narrow(({ station, destination, route, transfers, rideMinutes, meters }, ctx) => {
    const journey = route !== undefined || transfers !== undefined || rideMinutes !== undefined;
    if ((journey || meters !== undefined) && !station)
      return ctx.reject({ relativePath: ["station"], message: "请注明上车站。" });
    if (journey && !destination)
      return ctx.reject({ relativePath: ["destination"], message: "请注明目的地。" });
    return true;
  })
  .brand("submittedTerms");

const candidate = type({
  "+": "reject",
  url: listing.get("url").describe("房源库中已有的详情链接"),
  reason: text.describe("与备选比较，注明差值方向。比较通勤时写明目的地"),
  "terms?": submittedTerms.describe("金额单位为元，未知省略，免费填 0"),
  "caution?": text.describe("本套特有风险和待核实事项"),
});

export const draft = type({
  "+": "reject",
  "target?": positiveInt
    .or("'new'")
    .describe("默认追加到今日最新分析，指定编号可更新旧报告，new 另开报告"),
  title: text,
  summary: text.describe("约看顺序、代价和改变选择的条件。更新时突出变化"),
  caveat: text.describe(
    "分平台列范围、查阅量、核验详情数、入选量与排除原因，注明时效、限制和共同待核项",
  ),
  candidates: candidate.array().describe("按推荐顺序，无合适房源时传空数组"),
});

export const capture = type({
  filters,
  pages: type({ platform: "string", state: "string", message: "string", count }).array(),
  duplicates: count,
  matched: count,
  readMs: count,
});
export const receipt = capture.merge({ added: count, saved: count });
export const heading = type({
  id: count,
  series: count,
  title: "string",
  created: count,
  kind: "'analysis' | 'capture'",
  size: count,
});
const json = type("string.json.parse");
export const storedContent = type({
  summary: "string",
  caveat: "string",
  capture: json.to(receipt).or("null"),
});
export const storedItem = type({
  listing: savedListing,
  "terms?": json.to(terms),
  rent: listing.get("monthlyRent"),
  reason: "string | null",
  caution: "string | null",
});

export const archive = type({
  history: heading.merge({ versions: heading.array() }).array(),
  report: heading.merge(storedContent.out).merge({ items: storedItem.out.array() }).or("null"),
});
export type Archive = typeof archive.infer;

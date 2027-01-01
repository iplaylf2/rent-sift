import { filters, listing } from "@rent-sift/rentals";
import { type } from "arktype";

import { savedListing } from "./report.ts";

const count = type("number.integer >= 0 & number.safe");
const text = type(/\S/);
const amount = type("number >= 0");
const terms = type({
  "+": "reject",
  "monthlyFee?": amount.describe("每月固定附加费"),
  "brokerFee?": amount.describe("一次性中介费"),
  "deposit?": amount.describe("押金"),
  "paymentMonths?": type("number.integer > 0 & number.safe").describe("首期支付的月数"),
  "area?": "number > 0",
  "floor?": text.describe("楼层与电梯"),
  "available?": text.describe("挂牌入住日或随时入住，不用看房日期代替"),
  "station?": text.describe("上车站全名"),
  "destination?": text.describe("到达站或目的地"),
  "meters?": count.describe("到上车站的挂牌距离，米，不等同于步行距离"),
  "route?": text.describe("线路或换乘方案"),
  "transfers?": count,
  "rideMinutes?": count.describe("车内分钟数，不含步行和等车，注明估算依据"),
  "shortlist?": "boolean",
});
// Archived reports can predate the endpoint requirements for new submissions.
const submittedTerms = terms.narrow(
  ({ station, destination, route, transfers, rideMinutes, meters }, ctx) => {
    if (meters !== undefined && !station)
      return ctx.reject({ relativePath: ["station"], message: "挂牌站距需注明上车站。" });
    if (
      (route !== undefined || transfers !== undefined || rideMinutes !== undefined) &&
      (!station || !destination)
    )
      return ctx.reject({
        relativePath: [station ? "destination" : "station"],
        message: "线路、换乘或乘车时间需注明上车站和目的地。",
      });
    return true;
  },
);
const candidate = type({
  "+": "reject",
  url: listing.get("url").describe("房源库中已有的详情链接"),
  reason: text.describe("与具体备选比较，写明差值方向，通勤比较注明目的地"),
  "terms?": submittedTerms.describe("金额单位为元，未知省略，免费填 0。优先约看标记 shortlist"),
  "caution?": text.describe("本套特有风险和待核实事项"),
});

export const draft = type({
  "+": "reject",
  "target?": type("number.integer > 0 & number.safe | 'new'").describe(
    "默认更新今天最近的分析。可指定报告编号，独立需求传 new",
  ),
  title: text,
  summary: text.describe("约看顺序、代价和改变选择的条件。更新时突出变化"),
  caveat: text.describe(
    "按平台列范围、查阅量、详情核验量、入选量及排除原因。注明时效、限制和共同待核项",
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

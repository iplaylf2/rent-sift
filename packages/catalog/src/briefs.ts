import { filters, listing } from "@rent-sift/rentals";
import { type } from "arktype";

import type { savedListing } from "./report.ts";

const count = type("number.integer >= 0 & number.safe");
const text = type(/\S/);
const amount = type("number >= 0");
export const terms = type({
  "+": "reject",
  "monthlyFee?": amount.describe("每月固定附加费，元。未知省略，明确免费才填 0"),
  "brokerFee?": amount.describe("一次性中介费，元。未知省略"),
  "deposit?": amount.describe("押金金额，元"),
  "paymentMonths?": type("number.integer > 0 & number.safe").describe("首期支付的月数"),
  "area?": "number > 0",
  "floor?": text.describe("楼层与电梯"),
  "available?": text.describe("挂牌入住日或随时入住，不用看房日期代替"),
  "station?": text.describe("本段通勤的上车站，填写完整站名"),
  "destination?": text.describe(
    "本段通勤的到达站或目的地，与上车站一起填写。线路、换乘和乘车时间均对应这两个端点",
  ),
  "meters?": count.describe("挂牌站距，米"),
  "route?": text.describe("从 station 到 destination 的线路或换乘方案"),
  "transfers?": count,
  "rideMinutes?": count.describe(
    "从 station 到 destination 的车上分钟数，不含步行和等车。在报告中注明依据",
  ),
  "shortlist?": "boolean",
});
const candidate = type({
  "+": "reject",
  url: listing.get("url").describe("房源库中已有的详情链接"),
  reason: text.describe("与具体备选比较，说明取舍。写明比较对象和差值方向，比较通勤时写明目的地"),
  "terms?": terms.describe(
    "本次费用、入住和通勤快照。优先约看的少数房源标记 shortlist。只填有依据的字段",
  ),
  "caution?": text.describe("简述这套房特有的风险和需核实的事实，省略联系话术"),
});

export const draft = type({
  "+": "reject",
  "target?": type("number.integer > 0 & number.safe | 'new'").describe(
    "默认更新今天最近的分析。可指定报告编号，独立需求传 new",
  ),
  title: text,
  summary: text.describe("先约哪几套、代价差多少、什么情况该换选择。更新时突出影响决策的变化"),
  caveat: text.describe(
    "分平台说明列表范围、查阅量、详情核验量、入选量和主要排除原因。注明时效、采集限制和共同待核实事项",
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
export const content = type({
  summary: "string",
  caveat: "string",
  capture: "string | null",
});
export const annotation = type({
  rent: listing.get("monthlyRent"),
  reason: "string | null",
  caution: "string | null",
});

export type Archive = {
  history: (typeof heading.infer & { versions: (typeof heading.infer)[] })[];
  report:
    | (typeof heading.infer &
        Omit<typeof content.infer, "capture"> & {
          capture: typeof receipt.infer | null;
          items: (typeof annotation.infer & {
            listing: typeof savedListing.infer;
            terms?: typeof terms.infer;
          })[];
        })
    | null;
};

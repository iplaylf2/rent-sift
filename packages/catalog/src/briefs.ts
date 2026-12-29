import { filters, listing } from "@rent-sift/rentals";
import { type } from "arktype";

import type { savedListing } from "./report.ts";

const count = type("number.integer >= 0 & number.safe");
const text = type(/\S/);
const candidate = type({
  "+": "reject",
  url: listing.get("url").describe("房源库中已有的详情链接"),
  reason: text.describe("说明这套房源相对其他候选的优势和已知取舍，区分挂牌说法和已核实事实"),
  "caution?": text.describe("仅写这套房源特有、会改变选择的风险及需要追问的问题。没有就省略"),
});

export const draft = type({
  "+": "reject",
  "target?": type("number.integer > 0 & number.safe | 'new'").describe(
    "默认更新今天最近的找房分析。指定报告编号可继续更新该需求，只有独立需求才传 new",
  ),
  title: text,
  summary: text.describe("结合用户目标给出结论和下一步建议"),
  caveat: text.describe("交代信息来源、时效和采集限制。所有候选都要核实的事项只在这里写一次"),
  candidates: candidate.array().describe("按建议查看的顺序排列，没有合适房源时传空数组"),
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
          items: (typeof annotation.infer & { listing: typeof savedListing.infer })[];
        })
    | null;
};

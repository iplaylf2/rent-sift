import { checkFilters, filterFields, listing } from "@rent-sift/rentals";
import { type } from "arktype";

export const analysisFields = filterFields.merge({
  "+": "reject",
  "platform?": "string > 0",
  "starred?": "boolean",
  "reduced?": "boolean",
});

export const searchFields = analysisFields.merge({
  "+": "reject",
  "order?": "'recent' | 'low' | 'high'",
  "reportId?": type("number.integer > 0 & number.safe").describe("仅查该版本仍在库的房源"),
  "page?": "number.integer > 0 & number.safe",
});
export const search = searchFields.filter(checkFilters);

const rent = listing.get("monthlyRent");
const integer = type("number.integer & number.safe");
const count = type("number.integer >= 0 & number.safe");

export const snapshot = listing.merge({ "+": "reject", lastSeen: integer });
export const savedListing = snapshot.merge({
  "+": "reject",
  firstSeen: integer,
  starred: "0 | 1",
  previousRent: rent,
});
export const listings = savedListing.array();

export const prices = type({ "+": "reject", seen: integer, rent }).array();
export const metrics = type({
  "+": "reject",
  total: count,
  cityCount: count,
  priced: count,
  median: rent,
  lowest: rent,
  highest: rent,
  reductions: count,
  latest: integer.or("null"),
});
export const sources = type({
  "+": "reject",
  platform: "string",
  total: count,
  median: rent,
}).array();
export const buckets = type({ "+": "reject", start: count, total: count }).array();

export type History = typeof prices.infer;

export const analysis = type({
  "+": "reject",
  metrics,
  sources,
  buckets,
  step: "number",
  cities: "string[]",
});
export const report = analysis.merge({
  "+": "reject",
  items: listings,
  platforms: "string[]",
  page: count,
  pageCount: count,
});
export type Report = typeof report.infer;

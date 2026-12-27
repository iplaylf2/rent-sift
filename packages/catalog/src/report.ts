import { checkFilters, filterFields, listing } from "@rent-sift/rentals";
import { type } from "arktype";

export const analysisFields = filterFields.merge({
  "+": "reject",
  "platform?": "string > 0",
  "starred?": "boolean",
  "reduced?": "boolean",
});

export const search = analysisFields
  .merge({
    "+": "reject",
    "order?": "'recent' | 'low' | 'high'",
    "page?": "number.integer > 0 & number.safe",
  })
  .narrow(checkFilters);

const rent = listing.get("monthlyRent");
const integer = type("number.integer & number.safe");
const count = type("number.integer >= 0 & number.safe");

export const listings = listing
  .merge({
    "+": "reject",
    firstSeen: integer,
    lastSeen: integer,
    starred: "0 | 1",
    previousRent: rent,
  })
  .array();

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

export type Report = {
  metrics: typeof metrics.infer;
  sources: typeof sources.infer;
  buckets: typeof buckets.infer;
  step: number;
  items: typeof listings.infer;
  cities: string[];
  page: number;
  pageCount: number;
};

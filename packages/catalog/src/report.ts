import { listing } from "@rent-sift/rentals";
import * as z from "zod";

// SQLite returns untyped rows. Validate the query projections before exposing them to either client.
const rent = listing.shape.monthlyRent;
const count = z.int().nonnegative();
export const listings = listing
  .extend({
    firstSeen: z.int(),
    lastSeen: z.int(),
    starred: z.literal([0, 1]),
    previousRent: rent,
  })
  .array();

const price = z.strictObject({ seen: z.int(), rent });
export const prices = price.array();

export const metrics = z.strictObject({
  total: count,
  cityCount: count,
  priced: count,
  median: rent,
  lowest: rent,
  highest: rent,
  reductions: count,
  latest: z.int().nullable(),
});
export const sources = z.strictObject({ platform: z.string(), total: count, median: rent }).array();
export const buckets = z.strictObject({ start: count, total: count }).array();

export type History = z.output<typeof prices>;

export type Report = {
  metrics: z.output<typeof metrics>;
  sources: z.output<typeof sources>;
  buckets: z.output<typeof buckets>;
  step: number;
  items: z.output<typeof listings>;
  cities: string[];
  page: number;
  pageCount: number;
};

import type { Listing } from "@rent-sift/rentals";
import * as z from "zod";

// SQLite returns untyped rows. Validate the query projections before exposing them to either client.
const rent = z.number().positive().nullable();
const count = z.int().nonnegative();
const listing = z.strictObject({
  url: z.string(),
  platform: z.string(),
  city: z.string(),
  title: z.string(),
  details: z.string(),
  monthlyRent: rent,
  firstSeen: z.int(),
  lastSeen: z.int(),
  starred: z.literal([0, 1]),
  previousRent: rent,
}) satisfies z.ZodType<Listing>;
export const listings = listing.array();
export type SavedListing = z.infer<typeof listing>;

const price = z.strictObject({ seen: z.int(), rent });
export const prices = price.array();
export type PricePoint = z.infer<typeof price>;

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

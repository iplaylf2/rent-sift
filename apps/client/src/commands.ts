import type { History, Report } from "@rent-sift/catalog/report";
import { filters, type Preferences } from "@rent-sift/rentals";
import * as z from "zod";

import { analysisFilters } from "./filters.ts";

export type PageReport = {
  platform: string;
  state: "ready" | "needs_human" | "unrecognized" | "unavailable" | "rate_limited" | "busy";
  message: string;
  retryAfterSeconds?: number;
};

const byUrl = z.strictObject({ url: z.url() });
const empty = z.strictObject({});
const params = {
  search: analysisFilters.safeExtend({
    order: z.enum(["recent", "low", "high"]).optional(),
    page: z.int().positive().optional(),
  }),
  star: byUrl.extend({ starred: z.boolean() }),
  history: byUrl,
  remove: byUrl,
  demo: z.strictObject({ enabled: z.boolean() }),
  close: empty,
  open: byUrl,
  collect: filters,
};

type Results = {
  search: Report & { demo: boolean; preferences: Preferences | null };
  star: null;
  history: History;
  remove: null;
  demo: null;
  close: null;
  open: PageReport;
  collect: { pages: PageReport[]; saved: number };
};

export type Desktop = {
  [K in keyof typeof params]: {
    params: z.output<(typeof params)[K]>;
    result: Results[K];
  };
};

type Handlers = {
  [K in keyof Desktop]: (input: Desktop[K]["params"]) => Results[K] | Promise<Results[K]>;
};

const schemas: { [K in keyof Desktop]: { parse(raw: unknown): Desktop[K]["params"] } } = params;
const request = z.strictObject({ action: z.keyof(z.object(params)), params: z.unknown() });

export function dispatcher(handlers: Handlers) {
  function invoke<K extends keyof Desktop>(key: K, raw: unknown) {
    return handlers[key](schemas[key].parse(raw));
  }
  return (body: unknown) => {
    const { action, params: input } = request.parse(body);
    return invoke(action, input);
  };
}

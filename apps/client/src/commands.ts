import type { History, Report } from "@rent-sift/catalog/report";
import { checkFilters, filters, type Preferences } from "@rent-sift/rentals";
import { type } from "arktype";

import { analysisFields } from "./filters.ts";

export type PageReport = {
  platform: string;
  state: "ready" | "needs_human" | "unrecognized" | "unavailable" | "rate_limited" | "busy";
  message: string;
  retryAfterSeconds?: number;
};

const byUrl = type({ "+": "reject", url: "string.url" });
const params = {
  search: analysisFields
    .merge({
      "+": "reject",
      "order?": "'recent' | 'low' | 'high'",
      "page?": "number.integer > 0 & number.safe",
    })
    .narrow(checkFilters),
  star: byUrl.merge({ "+": "reject", starred: "boolean" }),
  history: byUrl,
  remove: byUrl,
  demo: type({ "+": "reject", enabled: "boolean" }),
  close: type({ "+": "reject" }),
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
    params: (typeof params)[K]["infer"];
    result: Results[K];
  };
};

type Handlers = {
  [K in keyof Desktop]: (input: Desktop[K]["params"]) => Results[K] | Promise<Results[K]>;
};

const schemas: { [K in keyof Desktop]: { assert(raw: unknown): Desktop[K]["params"] } } = params;
const request = type({
  "+": "reject",
  action: type(params).keyof(),
  params: type("object").narrow((input) => !Array.isArray(input)),
});

export function dispatcher(handlers: Handlers) {
  function invoke<K extends keyof Desktop>(key: K, raw: unknown) {
    return handlers[key](schemas[key].assert(raw));
  }
  return (body: unknown) => {
    const { action, params: input } = request.assert(body);
    return invoke(action, input);
  };
}

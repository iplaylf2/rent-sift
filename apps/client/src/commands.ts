import { type History, type Report, search } from "@rent-sift/catalog/report";
import { filters, type Preferences, preferences } from "@rent-sift/rentals";
import { type } from "arktype";

export type PageReport = {
  platform: string;
  state: "ready" | "needs_human" | "unrecognized" | "unavailable" | "rate_limited" | "busy";
  message: string;
  retryAfterSeconds?: number;
  account?: "signedIn" | "signedOut";
};

export type BrowserStatus = {
  mode: "idle" | "saved" | "external" | "active";
  tabs: (PageReport & { id: number; list: boolean; city: string | null })[];
};

const byUrl = type({ "+": "reject", url: "string.url" });
const saved = preferences.or("null");
const params = {
  search,
  star: byUrl.merge({ "+": "reject", starred: "boolean" }),
  history: byUrl,
  remove: byUrl,
  demo: type({ "+": "reject", enabled: "boolean" }),
  setPreferences: type({ "+": "reject", value: saved, expected: saved }),
  browserStatus: type({ "+": "reject" }),
  focus: type({ "+": "reject", id: "number.integer > 0 & number.safe" }),
  clearLogin: type({ "+": "reject" }),
  close: type({ "+": "reject" }),
  open: byUrl.merge({ "+": "reject", "login?": "boolean" }),
  collect: filters,
};

type Results = {
  search: Report & { demo: boolean; preferences: Preferences | null };
  star: null;
  history: History;
  remove: null;
  demo: null;
  setPreferences: null;
  browserStatus: BrowserStatus;
  focus: null;
  clearLogin: null;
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

import { archive } from "@rent-sift/catalog/briefs";
import { prices, report, search, snapshot } from "@rent-sift/catalog/report";
import { platforms } from "@rent-sift/platforms";
import { filters, preferences } from "@rent-sift/rentals";
import { type } from "arktype";

const count = type("number.integer >= 0 & number.safe");
const page = type({
  platform: "string",
  state: "'ready' | 'needs_human' | 'unrecognized' | 'unavailable' | 'rate_limited' | 'busy'",
  message: "string",
  "retryAfterSeconds?": count,
  "account?": "'signedIn' | 'signedOut'",
  "verification?": "'visible' | 'title' | 'waiting'",
});
export type PageReport = typeof page.infer;

const status = type({
  mode: "'idle' | 'saved' | 'external' | 'active'",
  pauses: page.array(),
  tabs: page.merge({ id: count, list: "boolean", city: "string | null" }).array(),
});
export type BrowserStatus = typeof status.infer;

const byUrl = type({ "+": "reject", url: "string.url" });
const byId = type({ "+": "reject", id: "number.integer > 0 & number.safe" });
const saved = preferences.or("null");
const empty = type({ "+": "reject" });
export const byPlatform = type({
  "+": "reject",
  platform: type.enumerated(...platforms.map(({ id }) => id)),
});
const params = {
  search,
  exportListings: search,
  importListings: type({ "+": "reject", text: "string", preview: "boolean" }),
  reports: byId.partial().merge({ "+": "reject", "follow?": "boolean" }),
  deleteReport: byId,
  star: byUrl.merge({ "+": "reject", starred: "boolean" }),
  history: byUrl,
  openListing: byUrl,
  remove: byUrl,
  demo: type({ "+": "reject", enabled: "boolean" }),
  setPreferences: type({ "+": "reject", value: saved, expected: saved }),
  browserStatus: empty,
  verification: empty,
  focus: byId,
  focusVerification: byPlatform,
  confirmResume: byPlatform,
  clearLogin: empty,
  close: empty,
  open: byUrl.merge({ "+": "reject", "login?": "boolean" }),
  collect: filters,
};

const results = {
  search: report.merge({ demo: "boolean", preferences: saved }),
  exportListings: snapshot.array(),
  importListings: type({ added: count, skipped: count, sample: snapshot.array() }),
  reports: archive,
  deleteReport: type.null,
  star: type.null,
  history: prices,
  openListing: type.null,
  remove: type.null,
  demo: type.null,
  setPreferences: type.null,
  browserStatus: status,
  verification: type({ platforms: "string[]", recovered: "string[]", external: "boolean" }),
  focus: type.null,
  focusVerification: type.null,
  confirmResume: type.null,
  clearLogin: type.null,
  close: type.null,
  open: page,
  collect: type({ pages: page.array(), saved: count, added: count, reportId: count.or("null") }),
};

export type Desktop = {
  [K in keyof typeof params]: {
    params: (typeof params)[K]["infer"];
    result: (typeof results)[K]["infer"];
  };
};

type Handlers = {
  [K in keyof Desktop]: (
    input: Desktop[K]["params"],
  ) => Desktop[K]["result"] | Promise<Desktop[K]["result"]>;
};

export const responses: { [K in keyof Desktop]: { assert(raw: unknown): Desktop[K]["result"] } } =
  results;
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

import type { Archive } from "@rent-sift/catalog/briefs";
import { type History, type Report, search, type snapshot } from "@rent-sift/catalog/report";
import { platforms } from "@rent-sift/platforms";
import { filters, type Preferences, preferences } from "@rent-sift/rentals";
import { type } from "arktype";

export type PageReport = {
  platform: string;
  state: "ready" | "needs_human" | "unrecognized" | "unavailable" | "rate_limited" | "busy";
  message: string;
  retryAfterSeconds?: number;
  account?: "signedIn" | "signedOut";
  verification?: "visible" | "title" | "waiting";
};

export type BrowserStatus = {
  mode: "idle" | "saved" | "external" | "active";
  pauses: PageReport[];
  tabs: (PageReport & { id: number; list: boolean; city: string | null })[];
};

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

type Results = {
  exportListings: (typeof snapshot.infer)[];
  importListings: { added: number; skipped: number; sample: (typeof snapshot.infer)[] };
  reports: Archive;
  deleteReport: null;
  search: Report & { demo: boolean; preferences: Preferences | null };
  star: null;
  history: History;
  openListing: null;
  remove: null;
  demo: null;
  setPreferences: null;
  browserStatus: BrowserStatus;
  verification: { platforms: string[]; recovered: string[]; external: boolean };
  focus: null;
  focusVerification: null;
  confirmResume: null;
  clearLogin: null;
  close: null;
  open: PageReport;
  collect: { pages: PageReport[]; saved: number; added: number; reportId: number | null };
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

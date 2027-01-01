import { archive } from "@rent-sift/catalog/briefs";
import { prices, report, search, snapshot } from "@rent-sift/catalog/report";
import {
  browserStatus,
  byPlatform,
  collectedPages,
  pageReport,
} from "@rent-sift/platforms/browser";
import { filters, preferences } from "@rent-sift/rentals";
import { type } from "arktype";

const count = type("number.integer >= 0 & number.safe");
const byUrl = type({ "+": "reject", url: "string.url" });
const byId = type({ "+": "reject", id: "number.integer > 0 & number.safe" });
const saved = preferences.or("null");
const empty = type({ "+": "reject" });

const definitions = {
  search: {
    params: search,
    result: report.merge({ "+": "reject", demo: "boolean", preferences: saved }),
  },
  exportListings: { params: search, result: snapshot.array() },
  importListings: {
    params: type({ "+": "reject", text: "string", preview: "boolean" }),
    result: type({ added: count, skipped: count, sample: snapshot.array() }),
  },
  reports: {
    params: byId.partial().merge({ "+": "reject", "follow?": "boolean" }),
    result: archive,
  },
  deleteReport: { params: byId, result: type.null },
  star: { params: byUrl.merge({ "+": "reject", starred: "boolean" }), result: type.null },
  history: { params: byUrl, result: prices },
  openListing: { params: byUrl, result: type.null },
  remove: { params: byUrl, result: type.null },
  demo: { params: type({ "+": "reject", enabled: "boolean" }), result: type.null },
  setPreferences: {
    params: type({ "+": "reject", value: saved, expected: saved }),
    result: type.null,
  },
  browserStatus: { params: empty, result: browserStatus },
  verification: {
    params: empty,
    result: type({ platforms: "string[]", recovered: "string[]", external: "boolean" }),
  },
  focus: { params: byId, result: type.null },
  focusVerification: { params: byPlatform, result: type.null },
  confirmResume: { params: byPlatform, result: type.null },
  clearLogin: { params: empty, result: type.null },
  close: { params: empty, result: type.null },
  open: { params: byUrl.merge({ "+": "reject", "login?": "boolean" }), result: pageReport },
  collect: {
    params: filters,
    result: type({
      "+": "reject",
      pages: collectedPages,
      saved: count,
      added: count,
      reportId: count.or("null"),
    }),
  },
};

const desktop = type(definitions);
export type Desktop = typeof desktop.infer;

type HandlerResult<K extends keyof Desktop> = Desktop[K]["result"] extends null
  ? void
  : Desktop[K]["result"];

type Handlers = {
  [K in keyof Desktop]: (
    input: Desktop[K]["params"],
  ) => HandlerResult<K> | Promise<HandlerResult<K>>;
};

export const commands: {
  [K in keyof Desktop]: {
    params: { assert(raw: unknown): Desktop[K]["params"] };
    result: { assert(raw: unknown): Desktop[K]["result"] };
  };
} = definitions;
const request = type({
  "+": "reject",
  action: desktop.keyof(),
  params: type("object").narrow((input) => !Array.isArray(input)),
});

export function dispatcher(handlers: Handlers) {
  async function invoke<K extends keyof Desktop>(key: K, raw: unknown) {
    const result = await handlers[key](commands[key].params.assert(raw));
    return result ?? null;
  }
  return (body: unknown) => {
    const { action, params: input } = request.assert(body);
    return invoke(action, input);
  };
}

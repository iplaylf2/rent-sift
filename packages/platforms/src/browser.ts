import { type } from "arktype";

import { platforms } from "./platforms.ts";

const count = type("number.integer >= 0 & number.safe");
export const byPlatform = type({
  "+": "reject",
  platform: type.enumerated(...platforms.map(({ id }) => id)),
});

export const pageReport = byPlatform.merge({
  "+": "reject",
  state: "'ready' | 'needs_human' | 'unrecognized' | 'unavailable' | 'rate_limited' | 'busy'",
  message: "string",
  "retryAfterSeconds?": count,
  "account?": "'signedIn' | 'signedOut'",
  "verification?": "'visible' | 'title' | 'waiting'",
});
export type PageReport = typeof pageReport.infer;

export const browserStatus = type({
  "+": "reject",
  mode: "'idle' | 'saved' | 'external' | 'active'",
  pauses: pageReport.array(),
  tabs: pageReport
    .merge({ "+": "reject", id: count, list: "boolean", city: "string | null" })
    .array(),
});
export type BrowserStatus = typeof browserStatus.infer;

export const collectedPages = pageReport.merge({ "+": "reject", count }).array();

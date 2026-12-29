import { Catalog } from "@rent-sift/catalog";
import { chromium, type Route } from "patchright";
import type { TestContext } from "vitest";

import { RentalBrowser } from "../src/browser.ts";

export async function session(t: TestContext, respond: (route: Route) => Promise<void>) {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const context = await browser.newContext();
  const requests: string[] = [];
  await context.route("**/*", (route) => {
    requests.push(route.request().url());
    return respond(route);
  });
  const db = new Catalog(":memory:");
  t.onTestFinished(() => db[Symbol.dispose]());
  const client = new RentalBrowser(() => db, {
    launch: async () => context,
    status: () => "idle",
    clear: async () => {},
  });
  return { client, requests, context, db };
}

export const html = (body: string) => ({ contentType: "text/html; charset=utf-8", body });

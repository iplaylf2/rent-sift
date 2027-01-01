import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Catalog } from "@rent-sift/catalog";
import type { BrowserContext, Route } from "patchright";
import type { TestContext } from "vitest";

import { RentalBrowser } from "../src/browser.ts";
import { browserProfile } from "../src/profile.ts";

export function session(t: TestContext, respond: (route: Route) => Promise<void>) {
  const dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-"));
  const db = new Catalog(":memory:");
  const profile = browserProfile(dir.path, true);
  const requests: string[] = [];
  let context: BrowserContext | undefined;

  async function launch() {
    if (context && !context.isClosed()) return context;
    context = await profile.launch();
    await context.setOffline(true);
    await context.route("**/*", (route) => {
      requests.push(route.request().url());
      return respond(route);
    });
    return context;
  }

  t.onTestFinished(async () => {
    await context?.close();
    db[Symbol.dispose]();
    dir[Symbol.dispose]();
  });
  const client = new RentalBrowser(() => db, { ...profile, launch });
  function pageAt(index = 0) {
    const page = context?.pages()[index];
    assert.ok(page, `Expected a browser tab at index ${index}`);
    return page;
  }
  const newPage = async () => (await launch()).newPage();
  return { client, requests, db, profile, newPage, pageAt };
}

export const html = (body: string) => ({ contentType: "text/html; charset=utf-8", body });

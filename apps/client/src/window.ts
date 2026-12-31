import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Catalog } from "@rent-sift/catalog";
import { dispatcher } from "@rent-sift/desktop";
import { TraversalError } from "arktype";
import { isCustomIssue } from "arktype/schema";
import { chromium } from "patchright";

import { RentalBrowser } from "./browser.ts";
import { createDemo } from "./demo.ts";
import { importListings } from "./sharing.ts";

const origin = "https://rent-sift.invalid";
const assets = new Map<string, [string, string]>([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/commands.js", ["commands.js", "text/javascript; charset=utf-8"]],
  ["/app.css", ["app.css", "text/css; charset=utf-8"]],
]);

export async function openDesktop(
  directory: string,
  db: Catalog,
  headless = false,
  browser = new RentalBrowser(() => db),
) {
  const context = await chromium.launchPersistentContext("", {
    headless,
    viewport: null,
    locale: "zh-CN",
    serviceWorkers: "block",
    acceptDownloads: false,
    args: ["--app=about:blank", "--window-size=1380,940"],
  });
  const page = context.pages()[0] ?? (await context.newPage());
  let demo: Catalog | undefined;
  const catalog = () => demo ?? db;
  function local() {
    if (demo) throw new Error("请先退出示例");
    return { db, browser };
  }
  const run = dispatcher({
    search: (query) => ({
      ...catalog().search(query),
      demo: !!demo,
      preferences: catalog().getPreferences(),
    }),
    exportListings: (query) => local().db.snapshots(query),
    importListings: ({ text, preview }) => importListings(local().db, text, preview),
    reports: ({ id, follow }) => catalog().reports(id, follow),
    deleteReport: ({ id }) => {
      catalog().deleteReport(id);
      return null;
    },
    star: ({ url, starred }) => {
      catalog().star(url, starred);
      return null;
    },
    history: ({ url }) => catalog().history(url),
    openListing: async ({ url }) => {
      await local().browser.openListing(url);
      return null;
    },
    remove: ({ url }) => {
      catalog().remove(url);
      return null;
    },
    demo: ({ enabled }) => {
      demo?.[Symbol.dispose]();
      demo = enabled ? createDemo() : undefined;
      return null;
    },
    setPreferences: ({ value, expected }) => {
      local().db.setPreferences(value, expected);
      return null;
    },
    browserStatus: () => local().browser.status(),
    verification: () => local().browser.verification(),
    confirmResume: ({ platform }) => {
      local().browser.access.confirm(platform);
      return null;
    },
    focusVerification: async ({ platform }) => {
      await local().browser.focusVerification(platform);
      return null;
    },
    focus: async ({ id }) => {
      await local().browser.focus(id);
      return null;
    },
    clearLogin: async () => {
      await local().browser.clearLogin();
      return null;
    },
    close: async () => {
      await local().browser.close();
      return null;
    },
    open: ({ url, login }) => local().browser.open(url, login),
    collect: async (filters) => {
      const { pages, saved, added, reportId } = await local().browser.collect(filters, {
        save: true,
      });
      return { pages, saved, added, reportId };
    },
  });
  const closed = new Promise<void>((resolve) => {
    context.once("close", async () => {
      demo?.[Symbol.dispose]();
      await browser.close().catch(console.error);
      resolve();
    });
  });
  page.once("close", () => {
    context.close().catch(console.error);
  });
  context.on("page", (extra) => {
    if (extra !== page) extra.close().catch(console.error);
  });

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.frame() !== page.mainFrame()) return route.abort();
    const asset = assets.get(url.pathname);
    if (asset && request.method() === "GET") {
      const [name, type] = asset;
      return route.fulfill({
        contentType: type,
        body: readFileSync(join(directory, name)),
        headers: {
          "Content-Security-Policy":
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
          "Cache-Control": "no-store",
        },
      });
    }
    if (
      url.pathname !== "/command" ||
      request.method() !== "POST" ||
      request.headers().origin !== origin ||
      !request.headers()["content-type"]?.startsWith("application/json")
    )
      return route.abort();
    let result: unknown;
    try {
      result = await run(request.postDataJSON());
    } catch (error) {
      const message =
        error instanceof TraversalError
          ? (error.arkErrors.issues.find(isCustomIssue)?.message ?? "请检查列表网址或筛选条件。")
          : error instanceof Error
            ? error.message
            : "操作失败。";
      return route.fulfill({ status: 400, json: { message } });
    }
    return route.fulfill({ json: result });
  });
  try {
    await page.goto(origin);
    return { page, closed };
  } catch (error) {
    await context.close();
    throw error;
  }
}

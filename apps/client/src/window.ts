import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Catalog } from "@rent-sift/catalog";
import { TraversalError } from "arktype";
import { chromium } from "patchright";

import { RentalBrowser } from "./browser.ts";
import { dispatcher } from "./commands.ts";
import { createDemo } from "./demo.ts";

const origin = "https://rent-sift.invalid";
const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/app.css", ["app.css", "text/css; charset=utf-8"]],
] as const);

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
  function capture() {
    if (demo) throw new Error("请先退出示例");
    return browser;
  }
  const run = dispatcher({
    search: (query) => ({
      ...catalog().search(query),
      demo: !!demo,
      preferences: catalog().getPreferences(),
    }),
    star: ({ url, starred }) => {
      catalog().star(url, starred);
      return null;
    },
    history: ({ url }) => catalog().history(url),
    remove: ({ url }) => {
      catalog().remove(url);
      return null;
    },
    demo: ({ enabled }) => {
      demo?.[Symbol.dispose]();
      demo = enabled ? createDemo() : undefined;
      return null;
    },
    close: async () => {
      await browser.close();
      return null;
    },
    open: ({ url }) => capture().open(url),
    collect: async (filters) => {
      const { pages, saved } = await capture().collect(filters, true);
      return { pages, saved };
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
    void context.close();
  });
  context.on("page", (extra) => {
    if (extra !== page) void extra.close();
  });

  // All requests terminate in this context. Rental sites use a different browser.
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.frame() !== page.mainFrame()) return route.abort();
    for (const [path, [name, type]] of assets) {
      if (url.pathname !== path || request.method() !== "GET") continue;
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
    try {
      const result = await run(request.postDataJSON());
      return route.fulfill({ json: result });
    } catch (error) {
      const message =
        error instanceof TraversalError
          ? "请输入有效的列表地址或筛选条件。"
          : error instanceof Error
            ? error.message
            : "操作失败，请重试。";
      return route.fulfill({ status: 400, json: { message } });
    }
  });
  try {
    await page.goto(origin);
    return { page, closed };
  } catch (error) {
    await context.close();
    throw error;
  }
}

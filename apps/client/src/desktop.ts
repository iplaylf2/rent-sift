import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Catalog } from "@rent-sift/catalog";
import { chromium } from "patchright";
import * as z from "zod";

import { RentalBrowser } from "./browser.ts";
import { createDemo } from "./demo.ts";
import { analysisFilters } from "./filters.ts";

const origin = "https://rent-sift.invalid";
const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/app.css", ["app.css", "text/css; charset=utf-8"]],
] as const);
const command = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("search"),
    query: analysisFilters.extend({
      order: z.enum(["recent", "low", "high"]).optional(),
      page: z.int().positive().optional(),
    }),
  }),
  z.strictObject({ action: z.literal("star"), url: z.url(), starred: z.boolean() }),
  z.strictObject({ action: z.literal("remove"), url: z.url() }),
  z.strictObject({ action: z.literal("history"), url: z.url() }),
  z.strictObject({ action: z.literal("open"), url: z.url() }),
  z.strictObject({ action: z.literal("collect") }),
  z.strictObject({ action: z.literal("close") }),
  z.strictObject({ action: z.literal("demo"), enabled: z.boolean() }),
]);
export type Command = z.infer<typeof command>;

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

  async function run(input: Command) {
    const catalog = demo ?? db;
    switch (input.action) {
      case "search":
        return { ...catalog.search(input.query), demo: !!demo };
      case "star":
        catalog.star(input.url, input.starred);
        return {};
      case "history":
        return catalog.history(input.url);
      case "remove":
        catalog.remove(input.url);
        return {};
      case "demo":
        demo?.[Symbol.dispose]();
        demo = input.enabled ? createDemo() : undefined;
        return {};
      case "close":
        await browser.close();
        return {};
      case "open":
        if (demo) throw new Error("请先退出示例");
        return browser.open(input.url);
      case "collect": {
        if (demo) throw new Error("请先退出示例");
        const { pages, saved } = await browser.collect({}, true);
        return { pages, saved };
      }
      default:
        throw new Error("无法识别的桌面命令");
    }
  }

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
      const input = command.parse(request.postDataJSON());
      const result = await run(input);
      return route.fulfill({ json: result });
    } catch (error) {
      const message =
        error instanceof z.ZodError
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

if (import.meta.main) {
  using db = new Catalog();
  const dir = fileURLToPath(
    new URL(import.meta.filename.endsWith(".ts") ? "../dist/ui/" : "./ui/", import.meta.url),
  );
  const { closed } = await openDesktop(dir, db);
  await closed;
}

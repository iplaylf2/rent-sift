import type { Catalog } from "@rent-sift/catalog";
import { type Platform, platformFor } from "@rent-sift/platforms";
import { type Filters, type Listing, listingsByUrl, matches } from "@rent-sift/rentals";
import { type BrowserContext, chromium, type Page } from "patchright";

import type { PageReport } from "./commands.ts";
import { handoff, inspect } from "./page.ts";

const navigationInterval = 5_000;
const minimumBackoff = 60_000;

function retryAt(value: string | undefined) {
  const now = Date.now();
  const deadline =
    value && /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value ?? "");
  return Math.max(now + minimumBackoff, Number.isSafeInteger(deadline) ? deadline : 0);
}

async function launch() {
  const browser = await chromium.launch({ headless: false });
  try {
    return await browser.newContext({ viewport: null, locale: "zh-CN", acceptDownloads: false });
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export class RentalBrowser {
  #context: Promise<BrowserContext> | undefined;
  #launch: () => Promise<BrowserContext>;
  #opening = false;
  #requested = new WeakMap<Page, { site: Platform; url: string }>();
  #denied = new WeakSet<Page>();
  #backoff = new Map<string, number>();
  #catalog: () => Catalog;

  constructor(catalog: () => Catalog, start = launch) {
    this.#catalog = catalog;
    this.#launch = start;
  }

  #site(page: Page) {
    return platformFor(new URL(page.url())) ?? this.#requested.get(page)?.site;
  }

  async #start() {
    const context = await this.#launch();
    context.once("close", () => {
      this.#context = undefined;
    });
    context.on("response", (response) => {
      const request = response.request();
      const status = response.status();
      const navigation = request.isNavigationRequest();
      if (!navigation && (status !== 429 || !["fetch", "xhr"].includes(request.resourceType())))
        return;
      if (request.serviceWorker() || response.frame().parentFrame()) return;

      const page = response.frame().page();
      if (status === 429) {
        const url = new URL(response.url());
        const site = platformFor(url) ?? this.#site(page);
        if (site && (navigation || site.host.test(url.hostname))) {
          const until = retryAt(response.headers()["retry-after"]);
          try {
            this.#catalog().pause(site.id, until);
          } catch (error) {
            // Keep this session paused even if a shared write failed.
            this.#backoff.set(site.id, Math.max(this.#backoff.get(site.id) ?? 0, until));
            console.error("共享平台冷却时间写入失败", error);
          }
        }
      }
      if (!navigation) return;
      if ([401, 403, 429].includes(status)) this.#denied.add(page);
      else if (response.ok()) this.#denied.delete(page);
    });
    return context;
  }

  #limit(platform: string): PageReport | undefined {
    const remaining =
      Math.max(this.#backoff.get(platform) ?? 0, this.#catalog().blockedUntil(platform)) -
      Date.now();
    if (remaining <= 0) return undefined;
    const retryAfterSeconds = Math.ceil(remaining / 1000);
    return {
      platform,
      state: "rate_limited",
      retryAfterSeconds,
      message: `平台限流，请至少等待 ${retryAfterSeconds} 秒，再手动检查原窗口。`,
    };
  }

  async #inspect(
    page: Page,
    site: Platform,
    action: "open" | "login" | "collect",
  ): Promise<{ report: PageReport; listings: Listing[] }> {
    const stop = this.#limit(site.id) ?? (this.#denied.has(page) ? handoff(site.id) : undefined);
    if (stop) return { report: stop, listings: [] };
    const result = await inspect(page, site, action);
    // A list request can return 429 while the tab is being read.
    const limit = this.#limit(site.id);
    return limit ? { report: limit, listings: [] } : result;
  }

  async open(input: string, login = false): Promise<PageReport> {
    const url = new URL(input);
    const site = platformFor(url);
    if (!site) throw new Error("请输入支持平台的 HTTPS 租房列表网址。");
    const platform = site.id;
    const action = login ? "login" : "open";
    const limit = this.#limit(platform);
    if (limit) return limit;
    if (this.#opening) {
      return { platform, state: "busy", message: "正在打开其他页面。" };
    }

    this.#opening = true;
    try {
      this.#context ??= this.#start().catch((error) => {
        this.#context = undefined;
        throw error;
      });
      const context = await this.#context;
      for (const tab of context.pages()) {
        if (this.#site(tab) !== site) continue;
        const same = this.#requested.get(tab)?.url === url.href || tab.url() === url.href;
        const { report } = await this.#inspect(tab, site, same ? action : "open");
        if (report.state !== "ready" || same) {
          if (!tab.isClosed()) await tab.bringToFront();
          return report;
        }
      }
      const remaining = this.#catalog().reserveNavigation(platform, Date.now(), navigationInterval);
      if (remaining > 0) {
        return (
          this.#limit(platform) ?? {
            platform,
            state: "busy",
            retryAfterSeconds: Math.ceil(remaining / 1000),
            message: "打开过于频繁，请使用现有页面。",
          }
        );
      }

      const page = await context.newPage();
      const paused = this.#limit(platform);
      if (paused) {
        await page.close();
        return paused;
      }
      this.#requested.set(page, { site, url: url.href });
      try {
        await page.goto(url.href, { waitUntil: "domcontentloaded" });
      } catch {
        return (
          this.#limit(platform) ?? {
            platform,
            state: "unavailable",
            message: "加载未完成，请用户检查原窗口，勿自动重试。",
          }
        );
      }
      return (await this.#inspect(page, site, action)).report;
    } finally {
      this.#opening = false;
    }
  }

  async collect(filters: Filters, save = false) {
    const context = await this.#context;
    const pages = [];
    const items: Listing[] = [];
    for (const page of context?.pages() ?? []) {
      const site = this.#site(page);
      if (!site) continue;
      const result = await this.#inspect(page, site, "collect");
      pages.push({ ...result.report, count: result.listings.length });
      items.push(...result.listings);
    }
    if (!pages.length) throw new Error("请先打开租房列表。");
    const listings = listingsByUrl(items);
    for (const [url, item] of listings) {
      if (!matches(item, filters)) listings.delete(url);
    }
    return {
      pages,
      listings: [...listings.values()],
      saved: save ? this.#catalog().save(listings) : 0,
    };
  }

  async close() {
    const context = await this.#context;
    await context?.browser()?.close();
  }
}

import type { Catalog } from "@rent-sift/catalog";
import { type Filters, type Listing, type Platform, platformFor, sift } from "@rent-sift/rentals";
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

// No scheduled retries. Only open() initiates a site navigation.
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
    if (remaining > 0) {
      return {
        platform,
        state: "rate_limited",
        retryAfterSeconds: Math.ceil(remaining / 1000),
        message: "平台限制了访问。已暂停该平台，请等待冷却结束后由用户检查原页面，不要自动重试。",
      };
    }
    return undefined;
  }

  async #inspect(
    page: Page,
    site: Platform,
    collect: boolean,
  ): Promise<{ report: PageReport; listings: Listing[] }> {
    const stop = this.#limit(site.id) ?? (this.#denied.has(page) ? handoff(site.id) : undefined);
    if (stop) return { report: stop, listings: [] };
    try {
      const result = await inspect(page, site, collect);
      const limit = this.#limit(site.id);
      return limit ? { report: limit, listings: [] } : result;
    } catch {
      return {
        report: {
          platform: site.id,
          state: "unavailable",
          message: "页面已切换或无法读取，请用户检查原窗口。",
        },
        listings: [],
      };
    }
  }

  async open(input: string): Promise<PageReport> {
    const url = new URL(input);
    const site = platformFor(url);
    if (!site) throw new Error("不支持该地址，请使用已支持平台的 HTTPS 租房列表网址。");
    const platform = site.id;
    const limit = this.#limit(platform);
    if (limit) return limit;
    if (this.#opening) {
      return { platform, state: "busy", message: "正在打开其他页面，已忽略并发请求。" };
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
        const { report } = await this.#inspect(tab, site, false);
        if (
          report.state !== "ready" ||
          this.#requested.get(tab)?.url === url.href ||
          tab.url() === url.href
        ) {
          await tab.bringToFront();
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
            message: "打开过于频繁，请先使用现有页面。本次没有发起请求。",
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
            message: "加载未完成，已保留窗口。请用户检查页面，不要自动重试。",
          }
        );
      }
      return (await this.#inspect(page, site, false)).report;
    } finally {
      this.#opening = false;
    }
  }

  async collect(filters: Filters, save = false) {
    const context = await this.#context;
    const pages = [];
    const listings: Listing[] = [];
    for (const page of context?.pages() ?? []) {
      const site = this.#site(page);
      if (!site) continue;
      const result = await this.#inspect(page, site, true);
      pages.push({ ...result.report, count: result.listings.length });
      listings.push(...result.listings);
    }
    if (!pages.length) throw new Error("请先打开租房列表。");
    const matches = sift(listings, filters);
    return {
      pages,
      listings: matches,
      saved: save && matches.length ? this.#catalog().save(matches) : 0,
    };
  }

  async close() {
    const context = await this.#context;
    await context?.browser()?.close();
  }
}

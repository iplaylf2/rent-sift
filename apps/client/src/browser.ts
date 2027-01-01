import type { Catalog } from "@rent-sift/catalog";
import {
  matchesLoginHome,
  type Platform,
  platformFor,
  platformForDetail,
  platformForLogin,
  platformForOrigin,
  platforms,
  savedDetail,
} from "@rent-sift/platforms";
import type { BrowserStatus, PageReport } from "@rent-sift/platforms/browser";
import { type Filters, type Listing, listingsByUrl, matches } from "@rent-sift/rentals";
import type { BrowserContext, Page } from "patchright";

import { PlatformAccess } from "./access.ts";
import { PageMonitor } from "./monitor.ts";
import { handoff, waitForVisible } from "./page.ts";
import { browserProfile } from "./profile.ts";

const navigationInterval = 5_000;
type BrowserProfile = ReturnType<typeof browserProfile>;

function verificationHold(platform: string) {
  return handoff(platform, "同平台窗口出现验证提示，正在等待原页面恢复。");
}

export class RentalBrowser {
  #context: Promise<BrowserContext> | undefined;
  #profile: BrowserProfile;
  #monitor: PageMonitor;
  #opening = false;
  #tabIds = new WeakMap<Page, number>();
  #lastId = 0;
  #requested = new WeakMap<Page, { site: Platform; url: string }>();
  readonly access: PlatformAccess;
  #catalog: () => Catalog;

  constructor(catalog: () => Catalog, profile: BrowserProfile = browserProfile()) {
    this.#catalog = catalog;
    this.access = new PlatformAccess(catalog);
    this.#profile = profile;
    this.#monitor = new PageMonitor(profile.verification, this.access);
  }

  #site(page: Page, url = new URL(page.url())) {
    return (
      platformFor(url) ??
      platformForDetail(url) ??
      platformForLogin(url) ??
      platforms.find((site) => matchesLoginHome(site, url)) ??
      (this.#monitor.pending.has(page) ? platformForOrigin(url) : undefined) ??
      this.#requested.get(page)?.site
    );
  }

  verification() {
    if (!this.#context) return { ...this.#profile.verification.external(), external: true };
    return this.#monitor.status();
  }

  async focusVerification(platform: string) {
    if (!this.#context && this.#profile.verification.external().platforms.includes(platform)) {
      await this.#profile.channel.send({ verification: platform });
      return;
    }
    return this.#monitor.focus(platform);
  }

  async #start() {
    const context = await this.#profile.launch();
    const stop = await this.#profile.channel
      .listen((action) =>
        "listing" in action
          ? this.openListing(action.listing)
          : this.focusVerification(action.verification),
      )
      .catch(() => {
        console.error("无法接收其他窗口的跳转请求。");
      });
    context.once("close", () => {
      stop?.();
      this.#context = undefined;
    });
    this.#monitor.watch(context, (page) => this.#site(page));
    return context;
  }

  async openListing(input: string) {
    const detail = savedDetail(input);
    if (!detail || !this.#catalog().hasListing(input, detail.site.id))
      throw new Error("请从房源库选择有效的原站房源。");
    if (!this.#context && this.#profile.status() === "external") {
      await this.#profile.channel.send({ listing: input });
      return;
    }
    const result = await this.#navigate(detail.site, detail.url, "detail");
    if (result.state !== "ready") throw new Error(result.message);
  }

  async open(input: string, login = false): Promise<PageReport> {
    const url = new URL(input);
    const site = platformFor(url);
    if (!site) throw new Error("请输入支持平台的 HTTPS 租房列表网址。");
    const target = login && site.login.onHomePage ? new URL("/", url) : url;
    return this.#navigate(site, target, login ? "login" : "open");
  }

  async #navigate(
    site: Platform,
    target: URL,
    mode: "open" | "login" | "detail",
  ): Promise<PageReport> {
    const platform = site.id;
    const login = mode === "login";
    const action = login ? "login" : "open";
    const limit = this.access.limit(platform);
    if (limit) return limit;
    if (this.#opening) {
      return { platform, state: "busy", message: "正在打开其他页面。" };
    }

    this.#opening = true;
    try {
      this.#context ??= this.#start().catch((error: unknown) => {
        this.#context = undefined;
        throw error;
      });
      const context = await this.#context;
      const tabs = context.pages();
      for (const challenged of tabs) {
        if (this.#monitor.pending.get(challenged) !== platform) continue;
        await challenged.bringToFront();
        const { report } = await this.#monitor.inspect(challenged, site, "status");
        if (report.state !== "ready") return report;
      }
      this.#monitor.dismiss(platform);
      const pending = tabs.find((tab) => platformForLogin(new URL(tab.url())) === site);
      if (pending) {
        await pending.bringToFront();
        return (await this.#monitor.inspect(pending, site, "status")).report;
      }
      let reusable: Page | undefined;
      for (const tab of tabs) {
        const current = new URL(tab.url());
        if (this.#site(tab, current) !== site) continue;
        const same =
          mode === "detail"
            ? current.origin === target.origin && current.pathname === target.pathname
            : platformForDetail(current) !== site &&
              (matchesLoginHome(site, current)
                ? login && current.origin === target.origin
                : this.#requested.get(tab)?.url === target.href || current.href === target.href);
        if (mode === "detail" && !same && platformForDetail(current) === site) {
          // Leave manually opened tabs and user navigations alone.
          if (this.#requested.get(tab)?.url === current.href) reusable = tab;
        }
        const { report } = await this.#monitor.inspect(tab, site, same ? action : "open");
        if (report.state !== "ready" || same) {
          if (!tab.isClosed()) await tab.bringToFront();
          return report;
        }
      }
      const remaining = this.#catalog().reserveNavigation(platform, Date.now(), navigationInterval);
      if (remaining === null) return this.access.limit(platform) ?? handoff(platform);
      if (remaining > 0) {
        const retryAfterSeconds = Math.ceil(remaining / 1000);
        return (
          this.access.limit(platform) ?? {
            platform,
            state: "busy",
            retryAfterSeconds,
            message: `打开过于频繁，请等 ${retryAfterSeconds} 秒。`,
          }
        );
      }

      const first = context.pages()[0];
      const page =
        reusable ??
        (first?.url() === "about:blank" && !this.#requested.has(first)
          ? first
          : await context.newPage());
      try {
        if (mode === "detail") await page.bringToFront();
        // Focusing or creating a tab can yield to a challenge or 429 in another tab.
        const paused = this.access.limit(platform);
        if (paused || [...this.#monitor.pending.values()].includes(platform)) {
          if (!reusable && page.url() === "about:blank") await page.close();
          return paused ?? verificationHold(platform);
        }
        if (reusable && this.#requested.get(page)?.url !== page.url()) return handoff(platform);
        this.#requested.set(page, { site, url: target.href });
        await page.goto(target.href, { waitUntil: "domcontentloaded" });
      } catch {
        return (
          this.access.limit(platform) ?? {
            platform,
            state: "unavailable",
            message: "加载未完成，请用户检查原窗口，勿自动重试。",
          }
        );
      }
      if (
        login &&
        page.url() === target.href &&
        !this.access.limit(platform) &&
        !this.#monitor.pending.has(page)
      ) {
        await waitForVisible(page.locator(site.login.entry), 3000);
      }
      const { report } = await this.#monitor.inspect(page, site, action);
      if (mode === "detail" && report.state === "ready") {
        const final = new URL(page.url());
        if (final.origin !== target.origin || final.pathname !== target.pathname)
          return handoff(platform, "平台跳转到了其他页面，请在原窗口确认房源是否仍在租。");
      }
      return report;
    } finally {
      this.#opening = false;
    }
  }

  async status(reader?: Catalog): Promise<BrowserStatus> {
    const context = await this.#context;
    if (!context)
      return { mode: this.#profile.status(), tabs: [], pauses: this.access.pauses(reader) };
    const tabs: BrowserStatus["tabs"] = [];
    for (const page of context.pages()) {
      const url = new URL(page.url());
      const site = this.#site(page, url);
      if (!site) continue;
      const { report } = await this.#monitor.inspect(page, site, "status");
      if (page.isClosed() || page.url() !== url.href) continue;
      const list = platformFor(url) === site;
      const city =
        list || matchesLoginHome(site, url) || platformForDetail(url) ? site.city(url) : null;
      const id = this.#tabIds.get(page) ?? ++this.#lastId;
      this.#tabIds.set(page, id);
      tabs.push({ ...report, id, list, city });
    }
    return { mode: "active", tabs, pauses: this.access.pauses() };
  }

  async focus(id: number) {
    const context = await this.#context;
    const tab = context?.pages().find((page) => this.#tabIds.get(page) === id && this.#site(page));
    if (!tab) throw new Error("平台窗口已关闭，请重新打开列表。");
    await tab.bringToFront();
  }

  async collect(filters: Filters, { save = false, includeListings = false } = {}) {
    const context = await this.#context;
    const start = performance.now();
    const results: Awaited<ReturnType<PageMonitor["inspect"]>>[] = [];
    const waiting = new Set<string>();
    for (const page of context?.pages() ?? []) {
      const url = new URL(page.url());
      const site = this.#site(page, url);
      if (!site) continue;
      if (matchesLoginHome(site, url) || platformForDetail(url)) {
        await this.#monitor.inspect(page, site, "open");
        continue;
      }
      if ([...this.#monitor.pending].some(([tab, id]) => tab !== page && id === site.id)) {
        results.push({ report: verificationHold(site.id), listings: [] });
        waiting.add(site.id);
        continue;
      }
      const result = await this.#monitor.inspect(page, site, "collect");
      if (result.report.verification) waiting.add(site.id);
      results.push(result);
    }
    if (!results.length) throw new Error("请先打开租房列表。");

    // A later tab can block an earlier one. Exclude its platform from both preview and storage.
    for (const id of this.#monitor.pending.values()) waiting.add(id);
    const items: Listing[] = [];
    const pages = results.map(({ report, listings }) => {
      const { platform } = report;
      const limit = this.access.limit(platform);
      if (limit) return { ...limit, count: 0 };
      if (waiting.has(platform) && !report.verification)
        return { ...verificationHold(platform), count: 0 };
      if (report.state === "ready") this.#monitor.dismiss(platform);
      items.push(...listings);
      return { ...report, count: listings.length };
    });
    const listings = listingsByUrl(items);
    const duplicates = items.length - listings.size;
    for (const [url, item] of listings) {
      if (!matches(item, filters)) listings.delete(url);
    }
    const stats = {
      filters,
      pages,
      duplicates,
      matched: listings.size,
      readMs: Math.round(performance.now() - start),
    };
    const storage =
      save && items.length
        ? this.#catalog().saveCapture(listings, stats)
        : { saved: 0, added: 0, reportId: null };
    return {
      ...stats,
      ...storage,
      ...(!save || includeListings ? { listings: [...listings.values()] } : {}),
    };
  }

  async close() {
    const context = await this.#context;
    await context?.close();
  }

  clearLogin() {
    return this.#profile.clear();
  }
}

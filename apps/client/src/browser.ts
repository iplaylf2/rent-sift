import { setTimeout as delay } from "node:timers/promises";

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
import { type Filters, type Listing, listingsByUrl, matches } from "@rent-sift/rentals";
import type { BrowserContext, Page } from "patchright";

import type { BrowserStatus, PageReport } from "./commands.ts";
import { handoff, inspect, type PageAction, waitForVisible } from "./page.ts";
import { browserProfile } from "./profile.ts";

const navigationInterval = 5_000;
const minimumBackoff = 60_000;
type BrowserProfile = ReturnType<typeof browserProfile>;

function retryAt(value: string | undefined) {
  const now = Date.now();
  const deadline =
    value && /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value ?? "");
  return Math.max(now + minimumBackoff, Number.isSafeInteger(deadline) ? deadline : 0);
}

export class RentalBrowser {
  #context: Promise<BrowserContext> | undefined;
  #profile: BrowserProfile;
  #verification = new Map<Page, string>();
  #recovered = new Map<string, Page>();
  #opening = false;
  #tabIds = new WeakMap<Page, number>();
  #lastId = 0;
  #requested = new WeakMap<Page, { site: Platform; url: string }>();
  #denied = new WeakSet<Page>();
  #backoff = new Map<string, number>();
  #catalog: () => Catalog;

  constructor(catalog: () => Catalog, profile: BrowserProfile = browserProfile()) {
    this.#catalog = catalog;
    this.#profile = profile;
  }

  #site(page: Page, url = new URL(page.url())) {
    return (
      platformFor(url) ??
      platformForDetail(url) ??
      platformForLogin(url) ??
      platforms.find((site) => matchesLoginHome(site, url)) ??
      (this.#verification.has(page) ? platformForOrigin(url) : undefined) ??
      this.#requested.get(page)?.site
    );
  }

  verification() {
    if (!this.#context) return { ...this.#profile.verification.external(), external: true };
    return {
      platforms: [...new Set(this.#verification.values())],
      recovered: [...this.#recovered.keys()],
      external: false,
    };
  }

  #dismiss(platform: string) {
    if (this.#recovered.delete(platform)) this.#profile.verification.set(platform, undefined);
  }

  #track(page: Page, platform?: string, recovered = false) {
    const previous = this.#verification.get(page);
    if (previous === platform) return;
    this.#verification.delete(page);
    if (platform) this.#verification.set(page, platform);
    if (previous && ![...this.#verification.values()].includes(previous)) {
      if (recovered) this.#recovered.set(previous, page);
      this.#profile.verification.set(previous, recovered ? "recovered" : undefined);
    }
    if (platform) {
      this.#recovered.delete(platform);
      this.#profile.verification.set(platform, "pending");
      void page.bringToFront().catch(() => undefined);
    }
  }

  async focusVerification(platform: string) {
    if (!this.#context && this.#profile.verification.external().platforms.includes(platform)) {
      await this.#profile.channel.send({ verification: platform });
      return;
    }
    for (const [page, id] of this.#verification) {
      if (id === platform && !page.isClosed()) {
        await page.bringToFront();
        return;
      }
    }
    throw new Error("当前没有待验证的窗口。");
  }

  // Dialogs can appear or disappear without navigation. Never refresh or collect here.
  async #monitor(context: BrowserContext) {
    while (!context.isClosed()) {
      await delay(1500, undefined, { ref: false });
      for (const page of context.pages()) {
        const site = platformForOrigin(new URL(page.url()));
        if (!site || page.isClosed()) continue;
        await this.#inspect(page, site, "status").catch(() => undefined);
      }
    }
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
      this.#verification.clear();
      this.#recovered.clear();
      this.#context = undefined;
    });
    const watch = (page: Page) => {
      const clearRecovery = () => {
        for (const [platform, tab] of this.#recovered) if (tab === page) this.#dismiss(platform);
      };
      page.once("close", () => {
        clearRecovery();
        this.#track(page);
      });
      page.on("domcontentloaded", async () => {
        clearRecovery();
        const site = platformForOrigin(new URL(page.url()));
        if (!site) return;
        const url = page.url();
        const result = await inspect(page, site, "status").catch(() => undefined);
        if (result?.report.verification && !page.isClosed() && page.url() === url)
          this.#track(page, site.id);
      });
    };
    for (const page of context.pages()) watch(page);
    context.on("page", watch);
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
        const site = platformFor(url) ?? platformForLogin(url) ?? this.#site(page);
        if (site && (navigation || site.host.test(url.hostname))) {
          const until = retryAt(response.headers()["retry-after"]);
          try {
            this.#catalog().pause(site.id, until);
          } catch (error) {
            this.#backoff.set(site.id, Math.max(this.#backoff.get(site.id) ?? 0, until));
            console.error("共享平台冷却时间写入失败", error);
          }
        }
      }
      if (!navigation) return;
      if ([401, 403, 429].includes(status)) this.#denied.add(page);
      else if (response.ok()) this.#denied.delete(page);
    });
    void this.#monitor(context);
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

  async #inspect(page: Page, site: Platform, action: PageAction): ReturnType<typeof inspect> {
    const stop = this.#limit(site.id);
    if (stop) return { report: stop, listings: [] };
    const checking = this.#verification.get(page) === site.id;
    const denied = this.#denied.has(page);
    const result = await inspect(page, site, checking ? "recovery" : denied ? "status" : action);
    if (result.report.verification && !page.isClosed()) this.#track(page, site.id);
    // A list request can return 429 while the tab is being read.
    const limit = this.#limit(site.id);
    if (limit) return { report: limit, listings: [] };
    if (denied && result.report.state === "ready")
      return { report: handoff(site.id, "原站拒绝访问，请检查原窗口。"), listings: [] };
    if (checking && result.report.state === "ready" && !page.isClosed()) {
      this.#track(page, undefined, true);
      if (action === "collect") return this.#inspect(page, site, action);
    }
    return result;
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
      const tabs = context.pages();
      for (const challenged of tabs) {
        if (this.#verification.get(challenged) !== platform) continue;
        await challenged.bringToFront();
        const { report } = await this.#inspect(challenged, site, "status");
        if (report.state !== "ready") return report;
      }
      this.#dismiss(platform);
      const pending = tabs.find((tab) => platformForLogin(new URL(tab.url())) === site);
      if (pending) {
        await pending.bringToFront();
        return (await this.#inspect(pending, site, "status")).report;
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
          if (this.#requested.get(tab)?.url !== current.href) continue;
          reusable = tab;
        }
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
            message:
              mode === "detail"
                ? `打开较快，请在 ${Math.ceil(remaining / 1000)} 秒后再点原页。`
                : "打开过于频繁，请使用现有页面。",
          }
        );
      }

      const first = context.pages()[0];
      const page =
        reusable ??
        (first?.url() === "about:blank" && !this.#requested.has(first)
          ? first
          : await context.newPage());
      const paused = this.#limit(platform);
      if (paused) {
        if (!reusable) await page.close();
        return paused;
      }
      if (
        reusable &&
        (this.#requested.get(page)?.url !== page.url() || this.#verification.has(page))
      )
        return handoff(platform);
      this.#requested.set(page, { site, url: target.href });
      try {
        if (mode === "detail") await page.bringToFront();
        await page.goto(target.href, { waitUntil: "domcontentloaded" });
      } catch {
        return (
          this.#limit(platform) ?? {
            platform,
            state: "unavailable",
            message: "加载未完成，请用户检查原窗口，勿自动重试。",
          }
        );
      }
      if (login && page.url() === target.href && !this.#denied.has(page)) {
        await waitForVisible(page.locator(site.login.entry), 3000);
      }
      const { report } = await this.#inspect(page, site, action);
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

  async status(): Promise<BrowserStatus> {
    const context = await this.#context;
    if (!context) return { mode: this.#profile.status(), tabs: [] };
    const tabs: BrowserStatus["tabs"] = [];
    for (const page of context.pages()) {
      const url = new URL(page.url());
      const site = this.#site(page, url);
      if (!site) continue;
      const { report } = await this.#inspect(page, site, "status");
      if (page.isClosed() || page.url() !== url.href) continue;
      const list = platformFor(url) === site;
      const city =
        list || matchesLoginHome(site, url) || platformForDetail(url) ? site.city(url) : null;
      const id = this.#tabIds.get(page) ?? ++this.#lastId;
      this.#tabIds.set(page, id);
      tabs.push({ ...report, id, list, city });
    }
    return { mode: "active", tabs };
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
    const pages = [];
    const items: Listing[] = [];
    for (const page of context?.pages() ?? []) {
      const url = new URL(page.url());
      const site = this.#site(page, url);
      if (!site || matchesLoginHome(site, url) || platformForDetail(url)) continue;
      if ([...this.#verification].some(([tab, id]) => tab !== page && id === site.id)) {
        pages.push({
          ...handoff(site.id, "同平台窗口出现验证提示，正在等待原页面恢复。"),
          count: 0,
        });
        continue;
      }
      const result = await this.#inspect(page, site, "collect");
      if (result.report.state === "ready") this.#dismiss(site.id);
      pages.push({ ...result.report, count: result.listings.length });
      items.push(...result.listings);
    }
    if (!pages.length) throw new Error("请先打开租房列表。");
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

import { setTimeout as delay } from "node:timers/promises";

import {
  type Platform,
  platformFor,
  platformForLogin,
  platformForOrigin,
} from "@rent-sift/platforms";
import type { BrowserContext, Page } from "patchright";

import type { PlatformAccess } from "./access.ts";
import { handoff, inspect, type PageAction } from "./page.ts";
import type { browserProfile } from "./profile.ts";

type Signals = ReturnType<typeof browserProfile>["verification"];

export class PageMonitor {
  #verification = new Map<Page, string>();
  #recovered = new Map<string, Page>();
  #denied = new WeakSet<Page>();
  #signals: Signals;
  #access: PlatformAccess;

  constructor(signals: Signals, access: PlatformAccess) {
    this.#signals = signals;
    this.#access = access;
  }

  get pending(): ReadonlyMap<Page, string> {
    return this.#verification;
  }

  status() {
    return {
      platforms: [...new Set(this.#verification.values())],
      recovered: [...this.#recovered.keys()],
      external: false,
    };
  }

  dismiss(platform: string) {
    if (this.#recovered.delete(platform)) this.#signals.set(platform, undefined);
  }

  #track(page: Page, platform?: string, recovered = false) {
    const previous = this.#verification.get(page);
    if (previous === platform) return;
    this.#verification.delete(page);
    if (platform) this.#verification.set(page, platform);
    if (previous && ![...this.#verification.values()].includes(previous)) {
      if (recovered) this.#recovered.set(previous, page);
      this.#signals.set(previous, recovered ? "recovered" : undefined);
    }
    if (platform) {
      this.#recovered.delete(platform);
      this.#signals.set(platform, "pending");
      page.bringToFront().catch(() => undefined);
    }
  }

  async focus(platform: string) {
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
        await this.inspect(page, site, "open").catch(() => undefined);
      }
    }
  }

  watch(context: BrowserContext, siteOf: (page: Page) => Platform | undefined) {
    context.once("close", () => {
      this.#verification.clear();
      this.#recovered.clear();
    });
    const watch = (page: Page) => {
      const clearRecovery = () => {
        for (const [platform, tab] of this.#recovered) if (tab === page) this.dismiss(platform);
      };
      page.once("close", () => {
        clearRecovery();
        this.#track(page);
      });
      page.on("domcontentloaded", async () => {
        clearRecovery();
        const site = platformForOrigin(new URL(page.url()));
        if (!site) return;
        await this.inspect(page, site, "open").catch(() => undefined);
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
        const site = platformFor(url) ?? platformForLogin(url) ?? siteOf(page);
        if (site && (navigation || site.host.test(url.hostname))) {
          this.#access.pause(site.id, response.headers()["retry-after"]);
        }
      }
      if (!navigation) return;
      if ([401, 403, 429].includes(status)) this.#denied.add(page);
      else if (response.ok()) this.#denied.delete(page);
    });
    this.#monitor(context).catch(console.error);
  }

  async inspect(page: Page, site: Platform, action: PageAction): ReturnType<typeof inspect> {
    const stop = this.#access.limit(site.id);
    if (stop) return { report: stop, listings: [] };
    const checking = this.#verification.get(page) === site.id;
    const denied = this.#denied.has(page);
    const result = await inspect(page, site, denied ? "status" : action, checking);
    if (result.report.verification && !page.isClosed()) this.#track(page, site.id);
    if (result.report.state === "rate_limited") this.#access.pause(site.id);
    // A list request can return 429 while the tab is being read.
    const limit = this.#access.limit(site.id);
    if (limit) return { report: limit, listings: [] };
    if (denied && result.report.state === "ready")
      return { report: handoff(site.id, "原站拒绝访问，请检查原窗口。"), listings: [] };
    if (
      checking &&
      (result.report.state === "ready" || result.report.state === "unrecognized") &&
      !page.isClosed()
    )
      this.#track(page, undefined, true);
    return result;
  }
}

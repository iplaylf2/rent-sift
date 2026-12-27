import { type Filters, parseListing, platformFor, sift } from "@rent-sift/rentals";
import { type BrowserContext, chromium, type Page } from "patchright";

async function readPage(page: Page) {
  const url = new URL(page.url());
  const site = platformFor(url);
  if (!site) return { status: "请在浏览器中完成登录或验证，回到支持的租房列表页。", listings: [] };

  const snapshot = await page.evaluate((selectors) => {
    function visibleText(node: HTMLElement | null) {
      if (!node?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return "";
      // biome-ignore lint/performance/useDomNodeTextContent: Exclude text hidden by the site.
      return node.innerText;
    }
    const cards = Array.from(document.querySelectorAll<HTMLElement>(selectors.card))
      .filter((card) => card.checkVisibility())
      .map((card) => {
        const link = card.querySelector<HTMLAnchorElement>(selectors.link);
        return {
          href: link?.getAttribute("href") ?? "",
          title: visibleText(link),
          price: visibleText(card.querySelector(selectors.price)),
          details: Array.from(card.querySelectorAll<HTMLElement>(selectors.details))
            .map(visibleText)
            .join(" "),
        };
      });
    return { url: location.href, cards };
  }, site.selectors);

  if (snapshot.url !== url.href) throw new Error("页面已切换");
  const listings = snapshot.cards
    .map((card) => parseListing(site, url, card))
    .filter((listing) => listing !== undefined);
  return {
    platform: site.id,
    status: listings.length
      ? "已读取"
      : "未识别到房源，请检查页面是否加载完成、需要验证或没有结果。",
    listings,
  };
}

export async function collectRentals(tabs: Page[], filters: Filters) {
  if (!tabs.length) throw new Error("请先使用 open_rentals 打开租房列表。");
  const results = await Promise.all(
    tabs.map((tab) =>
      readPage(tab).catch(() => ({ status: "页面无法读取，请检查标签页后重试。", listings: [] })),
    ),
  );
  return {
    pages: results.map(({ listings, ...page }) => ({ ...page, count: listings.length })),
    listings: sift(
      results.flatMap((page) => page.listings),
      filters,
    ),
  };
}

// Share one temporary profile across tabs in this MCP connection only.
export class RentalBrowser {
  #context: Promise<BrowserContext> | undefined;

  async #launch() {
    const browser = await chromium.launch({ headless: false });
    browser.once("disconnected", () => {
      this.#context = undefined;
    });
    try {
      return await browser.newContext({ viewport: null, locale: "zh-CN", acceptDownloads: false });
    } catch (error) {
      await browser.close();
      throw error;
    }
  }

  async open(input: string) {
    const url = new URL(input);
    const site = platformFor(url);
    if (!site) throw new Error("不支持该地址，请从 list_platforms 中选择租房列表页。");

    this.#context ??= this.#launch().catch((error) => {
      this.#context = undefined;
      throw error;
    });
    const page = await (await this.#context).newPage();
    try {
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
    } catch {
      await page.close();
      throw new Error("无法打开租房列表，请检查网址和网络连接。");
    }
    return {
      platform: site.id,
      status:
        platformFor(new URL(page.url())) === site
          ? "已打开，请选择筛选条件后调用 collect_rentals。"
          : "请用户在浏览器中完成登录或验证，回到租房列表后调用 collect_rentals。",
    };
  }

  async collect(filters: Filters) {
    const context = await this.#context;
    return collectRentals(context?.pages() ?? [], filters);
  }

  async close() {
    const context = await this.#context;
    await context?.browser()?.close();
  }
}

import { type Listing, type Platform, parseListing, platformFor } from "@rent-sift/rentals";
import type { Page } from "patchright";

export type PageReport = {
  platform: string;
  state: "ready" | "needs_human" | "unrecognized" | "unavailable" | "rate_limited" | "busy";
  message: string;
  retryAfterSeconds?: number;
};

export function handoff(platform: string): PageReport {
  return {
    platform,
    state: "needs_human",
    message:
      "请暂停该平台的操作，保留窗口。请用户在原标签页完成登录或验证并回到列表，用户确认后再调用 collect_rentals。不要自动重试。",
  };
}

// Check the page and read its cards in the same document, including for same-URL overlays.
export async function inspect(
  page: Page,
  site: Platform,
  collect: boolean,
): Promise<{ report: PageReport; listings: Listing[] }> {
  const url = new URL(page.url());
  const platform = site.id;
  if (platformFor(url) !== site) return { report: handoff(platform), listings: [] };

  const snapshot = await page.evaluate(
    ({ selectors, readCards, expectedUrl }) => {
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- Patchright serializes this callback into the page.
      function visible(node: HTMLElement) {
        if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
          return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }
      function visibleText(node: HTMLElement | null) {
        if (!node || !visible(node)) return "";
        // innerText excludes text hidden by the site.
        return node.innerText;
      }

      const prompt =
        /人机验证|安全验证|访问验证|滑动验证|请完成验证|请完成安全校验|访问过于频繁|访问受限|请先登录|登录后查看|captcha|security check/i;
      const challenge = [
        'input[type="password"]',
        'input[autocomplete="one-time-code"]',
        'iframe[src*="captcha" i]',
        'iframe[title*="验证"]',
        'iframe[src*="/verify" i]',
        '[id*="captcha" i]',
        '[class*="captcha" i]',
        '[class*="geetest" i]',
      ];
      if (
        location.href !== expectedUrl ||
        prompt.test(document.title) ||
        (!document.querySelector(selectors.card) && prompt.test(visibleText(document.body))) ||
        Array.from(document.querySelectorAll<HTMLElement>(challenge.join(","))).some(visible) ||
        Array.from(
          document.querySelectorAll<HTMLElement>(
            'dialog, [role="dialog"], h1, h2, [aria-modal="true"], [class*="verify" i], [class*="modal" i]',
          ),
        ).some((node) => prompt.test(visibleText(node)))
      ) {
        return null;
      }

      if (!readCards) return [];
      return Array.from(document.querySelectorAll<HTMLElement>(selectors.card))
        .filter(visible)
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
    },
    { selectors: site.selectors, readCards: collect, expectedUrl: url.href },
  );

  if (!snapshot || page.url() !== url.href) return { report: handoff(platform), listings: [] };
  const listings = snapshot
    .map((card) => parseListing(site, url, card))
    .filter((item) => item !== undefined);
  if (collect && !listings.length) {
    return {
      report: {
        platform,
        state: "unrecognized",
        message: "未识别到房源。请用户检查页面是否加载完成、需要验证或没有结果，不要自动刷新。",
      },
      listings,
    };
  }
  return {
    report: {
      platform,
      state: "ready",
      message: collect ? "已读取" : "已打开，可在窗口中调整筛选条件。",
    },
    listings,
  };
}

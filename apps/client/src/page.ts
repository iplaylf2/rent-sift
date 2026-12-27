import { type Listing, type Platform, parseListing, platformFor } from "@rent-sift/rentals";
import type { Page } from "patchright";

import type { PageReport } from "./commands.ts";

export function handoff(platform: string): PageReport {
  return {
    platform,
    state: "needs_human",
    message: "已暂停采集。请检查原窗口，按需登录或验证，回到列表后确认再采集。",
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

  const snapshot = await page
    .evaluate(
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
    )
    .catch((error: unknown) => {
      if (page.isClosed() || page.url() !== url.href) return null;
      throw error;
    });

  if (page.isClosed())
    return {
      report: { platform, state: "unavailable", message: "列表窗口已关闭。" },
      listings: [],
    };
  if (!snapshot || page.url() !== url.href) return { report: handoff(platform), listings: [] };
  const listings = snapshot
    .map((card) => parseListing(site, url, card))
    .filter((item) => item !== undefined);
  if (collect && !listings.length) {
    return {
      report: {
        platform,
        state: "unrecognized",
        message: "未识别到房源，请人工检查列表，勿自动刷新。",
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

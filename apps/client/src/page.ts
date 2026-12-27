import { type Platform, matchesList } from "@rent-sift/platforms";
import { parseListing } from "@rent-sift/platforms/listings";
import type { Listing } from "@rent-sift/rentals";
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
  action: "open" | "login" | "collect",
): Promise<{ report: PageReport; listings: Listing[] }> {
  const url = new URL(page.url());
  const platform = site.id;
  if (!matchesList(site, url)) return { report: handoff(platform), listings: [] };

  const snapshot = await page
    .evaluate(
      ({ selectors, action: intent, expectedUrl, host }) => {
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
          /人机验证|安全验证|访问验证|滑动验证|请完成验证|请完成安全校验|访问过于频繁|访问受限|请先登录|登录后查看|扫码登录|短信登录|验证码登录|captcha|security check/i;
        const challenge = [
          'input[type="password"]',
          'input[autocomplete="one-time-code"]',
          'iframe[src*="captcha" i]',
          'iframe[src*="/login" i]',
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

        if (intent === "login") {
          const entries = Array.from(
            document.querySelectorAll<HTMLElement>("a, button, [role=button]"),
          ).filter((node) => {
            if (!/^登\s*录(?:\s*[/／]\s*注册)?$/.test(visibleText(node).trim())) return false;
            if (
              node.closest('form, [form], dialog, [role="dialog"], [aria-modal="true"]') ||
              node.closest(selectors.card)
            )
              return false;
            const rect = node.getBoundingClientRect();
            if (
              rect.top > 160 ||
              !node.contains(
                document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
              )
            )
              return false;
            const href = node.closest("a")?.getAttribute("href");
            if (!href || /^javascript:\s*(?:void\(0\))?;?$/i.test(href)) return true;
            const link = URL.parse(href, document.baseURI);
            return (
              link &&
              link.protocol === "https:" &&
              !link.port &&
              !link.username &&
              !link.password &&
              new RegExp(host).test(link.hostname)
            );
          });
          if (entries.length !== 1) return "manual";
          entries[0]!.click();
          return "clicked";
        }
        if (intent === "open") return [];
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
      { selectors: site.selectors, action, expectedUrl: url.href, host: site.host.source },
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
  if (typeof snapshot === "string") {
    const message =
      snapshot === "clicked"
        ? "已点击登录入口。请在原站完成登录，回到列表后确认。"
        : "未能确定唯一的登录入口。请在原窗口手动登录或确认已登录。";
    return { report: { platform, state: "needs_human", message }, listings: [] };
  }
  const collect = action === "collect";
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

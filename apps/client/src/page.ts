import { matchesLoginHome, type Platform } from "@rent-sift/platforms";
import { listingReader } from "@rent-sift/platforms/listings";
import type { Listing } from "@rent-sift/rentals";
import type { Page } from "patchright";

import type { PageReport } from "./commands.ts";

export function handoff(platform: string): PageReport {
  return {
    platform,
    state: "needs_human",
    message: "请在原窗口完成登录或验证，完成后确认。",
  };
}

// Check the page and read its cards in the same document, including for same-URL overlays.
export async function inspect(
  page: Page,
  site: Platform,
  action: "open" | "login" | "status" | "collect",
): Promise<{ report: PageReport; listings: Listing[] }> {
  const url = new URL(page.url());
  const platform = site.id;
  const read = listingReader(site, url);
  if (!read && (action === "collect" || !matchesLoginHome(site, url)))
    return { report: handoff(platform), listings: [] };

  const snapshot = await page
    .evaluate(
      ({ selectors, action: intent, expectedUrl, entry }) => {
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
          'input[placeholder*="验证码"]',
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
              'dialog, [role="dialog"], h1, h2, [aria-modal="true"], [class*="verify" i], [class*="modal" i], [class*="login" i]',
            ),
          ).some((node) => prompt.test(visibleText(node)))
        ) {
          return null;
        }

        if (intent === "status") {
          // Only report visible controls. A public list or saved browser profile proves no identity.
          const signOut = Array.from(
            document.querySelectorAll<HTMLElement>(
              'header a, header button, nav a, nav button, .typeShowUser a, a[href^="/reglogin/logout"]',
            ),
          ).some(
            (node) =>
              !node.closest(selectors.card) &&
              /^(退出登录|退出账号|安全退出)$/.test(visibleText(node).trim()),
          );
          const signIn = Array.from(document.querySelectorAll<HTMLElement>(entry)).some(
            (node) => !node.closest(selectors.card) && /^登\s*录$/.test(visibleText(node).trim()),
          );
          if (signIn !== signOut) return signIn ? "signedOut" : "signedIn";
          return [];
        }
        if (intent === "login") {
          const controls = Array.from(document.querySelectorAll<HTMLElement>(entry)).filter(
            visible,
          );
          const control = controls[0];
          if (
            controls.length !== 1 ||
            !control ||
            !/^登\s*录$/.test(control.innerText.trim()) ||
            control.closest('form, [form], a, dialog, [role="dialog"], [aria-modal="true"]') ||
            control.closest(selectors.card)
          )
            return "manual";
          control.scrollIntoView({ behavior: "instant", block: "nearest", inline: "nearest" });
          const rect = control.getBoundingClientRect();
          if (rect.left >= innerWidth || rect.right <= 0) return "clipped";
          if (
            !control.contains(
              document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
            )
          )
            return "manual";
          control.click();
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
      {
        selectors: site.selectors,
        action,
        expectedUrl: url.href,
        entry:
          action === "status" && read
            ? (site.login.listEntry ?? site.login.entry)
            : site.login.entry,
      },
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
  if (snapshot === "signedIn" || snapshot === "signedOut") {
    return {
      report: {
        platform,
        state: "ready",
        account: snapshot,
        message: read ? "已打开列表。" : "已打开平台首页。",
      },
      listings: [],
    };
  }
  if (typeof snapshot === "string") {
    if (snapshot === "clipped") {
      return {
        report: {
          ...handoff(platform),
          message: "登录入口在窗口外，请拉宽原窗口后手动点击「登录」。",
        },
        listings: [],
      };
    }
    const opened =
      snapshot === "clicked" &&
      (await page
        .getByText(/^(扫码登录|短信登录|密码登录)$/)
        .filter({ visible: true })
        .first()
        .waitFor({ state: "visible", timeout: 4000 })
        .then(
          () => true,
          () => false,
        ));
    const message = opened
      ? "已打开登录弹窗。请在原站完成登录后确认。"
      : "未检测到登录弹窗，请在原窗口检查是否已登录。";
    return { report: { platform, state: "needs_human", message }, listings: [] };
  }
  const collect = action === "collect";
  const listings = read ? snapshot.map(read).filter((item) => item !== undefined) : [];
  if (collect && !listings.length) {
    return {
      report: {
        platform,
        state: "unrecognized",
        message: "未识别到房源，请手动检查列表。",
      },
      listings,
    };
  }
  return {
    report: {
      platform,
      state: "ready",
      message: collect ? "已读取" : read ? "已打开列表。" : "已打开平台首页。",
    },
    listings,
  };
}

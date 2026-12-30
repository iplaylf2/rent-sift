import {
  matchesLoginHome,
  type Platform,
  platformForDetail,
  platformForLogin,
  platformForOrigin,
} from "@rent-sift/platforms";
import { listingReader } from "@rent-sift/platforms/listings";
import type { Listing } from "@rent-sift/rentals";
import { errors, type Locator, type Page } from "patchright";

import type { PageReport } from "./commands.ts";

export type PageAction = "open" | "login" | "status" | "collect" | "recovery";

export function handoff(
  platform: string,
  message = "请检查原窗口，确认页面恢复后再继续。",
): PageReport {
  return { platform, state: "needs_human", message };
}

export async function waitForVisible(locator: Locator, timeout: number) {
  try {
    await locator.filter({ visible: true }).first().waitFor({ timeout });
    return true;
  } catch (error) {
    if (error instanceof errors.TimeoutError || locator.page().isClosed()) return false;
    throw error;
  }
}

// Check the page and read its cards in the same document, including for same-URL overlays.
export async function inspect(
  page: Page,
  site: Platform,
  action: PageAction,
): Promise<{ report: PageReport; listings: Listing[] }> {
  const url = new URL(page.url());
  const platform = site.id;
  const pause = (message?: string) => ({ report: handoff(platform, message), listings: [] });
  const read = listingReader(site, url);
  const detail = platformForDetail(url) === site;
  const login = platformForLogin(url) === site;
  const statusOnly = !read && !matchesLoginHome(site, url);
  if (statusOnly && platformForOrigin(url) !== site) return pause();
  if (!read && !statusOnly && action === "collect") return pause();

  const snapshot = await page
    .evaluate(
      ({ selectors, action: intent, expectedUrl, entry, kind }) => {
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

        if (location.href !== expectedUrl) return null;
        const verification =
          /人机验证|安全验证|访问验证|滑动验证|请完成验证|安全校验|安全检测|校验浏览器环境|captcha|security check/i;
        const loginPrompt = /请先登录|登录后查看|扫码登录|短信登录|验证码登录|密码登录/;
        const prompts = Array.from(
          document.querySelectorAll<HTMLElement>(
            'dialog, [role="dialog"], h1, h2, [aria-modal="true"], [class*="verify" i], [class*="modal" i], [class*="login" i]',
          ),
          visibleText,
        );
        if (!document.querySelector(selectors.card)) prompts.push(visibleText(document.body));
        const challenge = [
          'iframe[src*="captcha" i]',
          'iframe[title*="验证"]',
          'iframe[src*="/verify" i]',
          '[id*="captcha" i]',
          '[class*="captcha" i]',
          '[class*="geetest" i]',
        ];
        if (
          prompts.some((text) => verification.test(text)) ||
          Array.from(document.querySelectorAll<HTMLElement>(challenge.join(","))).some(visible)
        )
          return "visible";
        if (verification.test(document.title)) return "title";
        prompts.push(document.title);
        if (prompts.some((text) => /访问过于频繁|访问受限/.test(text))) return "restricted";
        if (
          prompts.some((text) => loginPrompt.test(text)) ||
          Array.from(
            document.querySelectorAll<HTMLElement>(
              'input[type="password"], input[autocomplete="one-time-code"], input[placeholder*="验证码"], iframe[src*="/login" i]',
            ),
          ).some(visible)
        )
          return "login";

        if (intent === "recovery") {
          if (document.readyState === "loading") return "waiting";
          if (kind === "list") {
            return Array.from(document.querySelectorAll<HTMLElement>(selectors.card)).some(
              (card) => visible(card) && visibleText(card.querySelector(selectors.link)).trim(),
            )
              ? "ready"
              : "waiting";
          }
          const text = visibleText(document.body);
          return kind === "detail" &&
            /元\s*\/\s*月/.test(text) &&
            /房屋信息|租赁方式|起租日期|出租方式/.test(text)
            ? "ready"
            : "waiting";
        }

        function isLogin(node: HTMLElement) {
          return !node.closest(selectors.card) && /^登\s*录$/.test(node.innerText.trim());
        }
        if (intent === "status") {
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
            (node) => visible(node) && isLogin(node),
          );
          if (signIn !== signOut) return signIn ? "signedOut" : "signedIn";
          return "ready";
        }
        if (intent === "login") {
          const [control, duplicate] = Array.from(
            document.querySelectorAll<HTMLElement>(entry),
          ).filter(visible);
          if (
            !control ||
            duplicate ||
            !isLogin(control) ||
            control.closest('form, [form], a, dialog, [role="dialog"], [aria-modal="true"]')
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
        if (intent === "open") return "ready";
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
        action: statusOnly && action !== "recovery" ? "status" : action,
        kind: detail ? "detail" : read ? "list" : "other",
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
  if (!snapshot || page.url() !== url.href) return pause();
  if (snapshot === "visible" || snapshot === "title") {
    const result = pause(
      snapshot === "visible"
        ? "原窗口显示验证提示，请按页面指引处理。正在自动检测页面恢复状态。"
        : "页面标题出现验证提示，未看到验证控件。正在自动检测页面恢复状态。",
    );
    result.report.verification = snapshot;
    return result;
  }
  if (snapshot === "waiting") {
    const result = pause("正在等待原窗口显示房源。");
    result.report.verification = "waiting";
    return result;
  }
  if (snapshot === "restricted") return pause("原窗口提示访问受限，请暂停并检查原站。");
  if (login || snapshot === "login") return pause("请在原窗口完成登录后确认。");
  if (detail)
    return { report: { platform, state: "ready", message: "已打开房源详情。" }, listings: [] };
  if (statusOnly) return pause();
  if (snapshot === "clipped") return pause("请拉宽原窗口后手动点击「登录」。");
  if (snapshot === "clicked" || snapshot === "manual") {
    const opened =
      snapshot === "clicked" &&
      (await waitForVisible(page.getByText(/^(扫码登录|短信登录|密码登录)$/), 4000));
    return pause(
      opened
        ? "已打开登录弹窗。请在原站完成登录后确认。"
        : "未检测到登录弹窗，请在原窗口检查是否已登录。",
    );
  }
  if (typeof snapshot === "string") {
    const report: PageReport = {
      platform,
      state: "ready",
      message: read ? "已打开列表。" : "已打开平台首页。",
    };
    if (snapshot !== "ready") report.account = snapshot;
    return { report, listings: [] };
  }
  const listings = snapshot.map(read!).filter((item) => item !== undefined);
  const report: PageReport = listings.length
    ? { platform, state: "ready", message: "已读取" }
    : { platform, state: "unrecognized", message: "未识别到房源，请检查列表。" };
  return { report, listings };
}

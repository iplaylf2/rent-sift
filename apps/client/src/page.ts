import {
  matchesLoginHome,
  type Platform,
  platformForDetail,
  platformForLogin,
  platformForOrigin,
} from "@rent-sift/platforms";
import type { PageReport } from "@rent-sift/platforms/browser";
import { listingReader } from "@rent-sift/platforms/listings";
import type { Listing } from "@rent-sift/rentals";
import { errors, type Locator, type Page } from "patchright";

export type PageAction = "open" | "login" | "status" | "collect";

export function handoff(platform: string, message = "请检查原窗口的页面状态。"): PageReport {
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

function verificationPrompt(platform: string, kind: NonNullable<PageReport["verification"]>) {
  const message = {
    visible: "原窗口显示验证提示，请在原站处理。",
    title: "页面标题提示验证，未看到验证控件。",
    waiting: "等待原窗口显示房源。",
  };
  return { report: { ...handoff(platform, message[kind]), verification: kind }, listings: [] };
}

// Check the page and read its cards in the same document, including for same-URL overlays.
export async function inspect(
  page: Page,
  site: Platform,
  action: PageAction,
  checkRecovery = false,
): Promise<{ report: PageReport; listings: Listing[] }> {
  const url = new URL(page.url());
  const platform = site.id;
  const pause = (message?: string) => ({ report: handoff(platform, message), listings: [] });
  const reader = listingReader(site, url);
  const detail = platformForDetail(url) === site;
  const login = platformForLogin(url) === site;
  const home = matchesLoginHome(site, url);
  if (platformForOrigin(url) !== site || (home && action === "collect")) return pause();

  const snapshot = await page
    .evaluate(
      ({ selectors, intent, expectedUrl, entry, kind, recovering }) => {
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
        const cards = document.querySelectorAll<HTMLElement>(selectors.card);
        const notices = [
          "dialog",
          "h1",
          "h2",
          '[aria-modal="true"]',
          '[role="dialog"]',
          '[role="alertdialog"]',
          '[role="alert"]',
          '[role="status"]',
          '[aria-live="assertive"]',
          '[aria-live="polite"]',
          '[class*="verify" i]',
          '[class*="modal" i]',
          '[class*="login" i]',
        ];
        // A live region may wrap both a notice and the previous results.
        function noticeText(node: HTMLElement): string {
          if (node.closest(selectors.card) || !visible(node)) return "";
          if (!node.querySelector(selectors.card)) return node.innerText;
          return Array.from(node.childNodes, (child) =>
            child instanceof HTMLElement
              ? noticeText(child)
              : child instanceof Text
                ? child.data
                : "",
          ).join("");
        }
        const prompts = Array.from(
          document.querySelectorAll<HTMLElement>(notices.join(",")),
          noticeText,
        );
        if (!cards.length) prompts.push(visibleText(document.body));
        if ([...prompts, document.title].some((text) => /访问过于频繁|请求过于频繁/.test(text)))
          return "limited";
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
        if (prompts.some((text) => text.includes("访问受限"))) return "restricted";
        if (
          prompts.some((text) => loginPrompt.test(text)) ||
          Array.from(
            document.querySelectorAll<HTMLElement>(
              'input[type="password"], input[autocomplete="one-time-code"], input[placeholder*="验证码"], iframe[src*="/login" i]',
            ),
          ).some(visible)
        )
          return "login";

        if (recovering) {
          if (document.readyState === "loading") return "waiting";
          if (kind === "detail") {
            const text = visibleText(document.body);
            return /元\s*\/\s*月/.test(text) && /房屋信息|租赁方式|起租日期|出租方式/.test(text)
              ? "ready"
              : "waiting";
          }
          if (kind !== "list") return "waiting";
        }
        if (recovering || intent === "collect") {
          const links = [];
          const rows = [];
          for (const card of cards) {
            if (!visible(card)) continue;
            const link = card.querySelector<HTMLAnchorElement>(selectors.link);
            if (!link) continue;
            const title = visibleText(link).trim();
            if (!title) continue;
            const href = link.getAttribute("href") ?? "";
            if (intent !== "collect") {
              links.push(href);
              continue;
            }
            rows.push({
              href,
              title,
              price: visibleText(card.querySelector(selectors.price)),
              details: Array.from(
                card.querySelectorAll<HTMLElement>(selectors.details),
                visibleText,
              ).join(" "),
            });
          }
          return intent === "collect" ? rows : { links };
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
        return "ready";
      },
      {
        selectors: site.selectors,
        intent: reader || home ? action : "open",
        recovering: checkRecovery,
        kind: detail ? "detail" : reader ? "list" : "other",
        expectedUrl: url.href,
        entry:
          action === "status" && reader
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
  if (snapshot === "visible" || snapshot === "title" || snapshot === "waiting")
    return verificationPrompt(platform, snapshot);
  if (snapshot === "limited")
    return {
      report: { platform, state: "rate_limited", message: "原窗口提示访问过于频繁。" },
      listings: [],
    };
  if (snapshot === "restricted") return pause("原窗口提示访问受限，请暂停并检查原站。");
  if (login || snapshot === "login") return pause("请在原窗口完成登录后确认。");
  if (detail)
    return { report: { platform, state: "ready", message: "已打开房源详情。" }, listings: [] };
  if (!reader && !home) return pause();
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
  if (!Array.isArray(snapshot)) {
    if (typeof snapshot === "object" && (!reader || !snapshot.links.some(reader.detailUrl)))
      return verificationPrompt(platform, "waiting");
    const report: PageReport = {
      platform,
      state: "ready",
      message: reader ? "已打开列表。" : "已打开平台首页。",
    };
    if (snapshot === "signedIn" || snapshot === "signedOut") report.account = snapshot;
    return { report, listings: [] };
  }
  if (!reader) return pause();
  const listings = snapshot.map(reader.read).filter((item) => item !== undefined);
  if (checkRecovery && !listings.length) return verificationPrompt(platform, "waiting");
  const report: PageReport = listings.length
    ? { platform, state: "ready", message: "已读取" }
    : { platform, state: "unrecognized", message: "未识别到房源，请检查列表。" };
  return { report, listings };
}

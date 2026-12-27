import { Check, Copy, Trash2, X } from "@lucide/solid";
import type { PricePoint, SavedListing } from "@rent-sift/catalog";
import { platforms } from "@rent-sift/rentals";
import { createMemo, createSignal, For, Loading, onSettled, type Element } from "solid-js";

import type { PageReport } from "../src/page.ts";
import { call, date, errorText, money, platformName } from "./client.ts";
import { Change } from "./Overview.tsx";

function Dialog(props: { title: string; onClose: () => void; children: Element }) {
  let dialog: HTMLDialogElement | undefined;
  onSettled(() => dialog?.showModal());
  return (
    <dialog
      ref={(element) => {
        dialog = element;
      }}
      onCancel={() => props.onClose()}
      aria-label={props.title}
    >
      <div class="spread">
        <h2>{props.title}</h2>
        <button type="button" class="icon" aria-label="关闭" onClick={() => props.onClose()}>
          <X />
        </button>
      </div>
      {props.children}
    </dialog>
  );
}

function guidance(report: PageReport) {
  if (report.state === "needs_human")
    return "请在原窗口检查访问状态，完成登录或验证。回到列表后，点击「保存当前房源」。";
  if (report.state === "rate_limited")
    return `平台已限制访问，请至少等待 ${report.retryAfterSeconds} 秒，然后检查原窗口。`;
  return report.message;
}

export function Capture(props: { onClose: () => void; refresh: () => void }) {
  const [url, setUrl] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [messages, setMessages] = createSignal<string[]>([]);
  async function run(action: "open" | "collect" | "close") {
    setBusy(true);
    try {
      if (action === "open") {
        const result = await call<PageReport>({ action, url: url().trim() });
        setMessages([guidance(result)]);
      } else if (action === "collect") {
        const { pages, saved } = await call<{ pages: PageReport[]; saved: number }>({ action });
        setMessages([
          `本次保存或更新 ${saved} 套房源`,
          ...pages
            .filter((p) => p.state !== "ready")
            .map((p) => `${platformName(p.platform)} · ${guidance(p)}`),
        ]);
        props.refresh();
      } else {
        await call({ action });
        setMessages(["采集窗口已关闭。"]);
      }
    } catch (e) {
      setMessages([errorText(e)]);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="采集房源" onClose={props.onClose}>
      <p>粘贴目标城市的租房列表网址，或选择示例地址。</p>
      <div class="examples">
        <For each={platforms}>
          {(p) => (
            <button type="button" onClick={() => setUrl(p.example)}>
              <i class={`dot ${p.id}`} />
              {platformName(p.id)} · {p.city(new URL(p.example))}
            </button>
          )}
        </For>
      </div>
      <form
        class="entry"
        onSubmit={(e) => {
          e.preventDefault();
          void run("open");
        }}
      >
        <input
          type="url"
          aria-label="列表网址"
          value={url()}
          onInput={(e) => setUrl(e.currentTarget.value)}
          required
          placeholder="https://…"
        />
        <button class="primary" disabled={busy() || !url().trim()} type="submit">
          打开列表
        </button>
      </form>
      <p>
        在采集窗口中完成验证、调整筛选条件，回到这里保存已打开的列表。登录和验证码只在原网站填写。
      </p>
      {messages().length > 0 && (
        <output class="notice">
          <For each={messages()}>{(message) => <span>{message}</span>}</For>
        </output>
      )}
      <div class="actions">
        <button type="button" disabled={busy()} onClick={() => void run("close")}>
          结束浏览
        </button>
        <button type="button" class="primary" disabled={busy()} onClick={() => void run("collect")}>
          {busy() ? "处理中…" : "保存当前房源"}
        </button>
      </div>
    </Dialog>
  );
}

export function Details(props: {
  item: SavedListing;
  demo: boolean;
  onClose: () => void;
  refresh: () => void;
}) {
  const [confirm, setConfirm] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const [error, setError] = createSignal("");
  const history = createMemo(() => call<PricePoint[]>({ action: "history", url: props.item.url }));

  async function remove() {
    if (!confirm()) {
      setConfirm(true);
      return;
    }
    try {
      await call({ action: "remove", url: props.item.url });
      props.refresh();
      props.onClose();
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(props.item.url);
      setCopied(true);
    } catch {
      setError(props.item.url);
    }
  }

  return (
    <Dialog title="房源详情" onClose={props.onClose}>
      <h3>{props.item.title}</h3>
      <p>
        {props.item.city} · {platformName(props.item.platform)} · {props.item.details}
      </p>
      <div class="big">
        {money(props.item.monthlyRent)}
        <small> / 月</small> <Change item={props.item} />
      </div>
      <p>
        首次采集 {new Date(props.item.firstSeen).toLocaleDateString("zh-CN")} · 最近采集{" "}
        {date(props.item.lastSeen)}
      </p>
      <h4>租金记录</h4>
      <div class="history">
        <Loading fallback="读取中…">
          <For each={history()}>
            {(point) => (
              <div class="spread">
                <span>{new Date(point.seen).toLocaleString("zh-CN")}</span>
                <b>{money(point.rent)}</b>
              </div>
            )}
          </For>
        </Loading>
      </div>
      {error() && <p role="alert">{error()}</p>}
      <div class="actions">
        <button type="button" class="danger" onClick={() => void remove()}>
          <Trash2 />
          {confirm() ? "确认删除房源和租金记录" : "移出房源库"}
        </button>
        {!props.demo && (
          <button type="button" class="primary" onClick={() => void copy()}>
            {copied() ? <Check /> : <Copy />}
            {copied() ? "已复制" : "复制原始链接"}
          </button>
        )}
      </div>
    </Dialog>
  );
}

import { Check, Copy, Trash2, X } from "@lucide/solid";
import type { Filters, Preferences } from "@rent-sift/rentals";
import { platforms } from "@rent-sift/rentals/platforms";
import { createMemo, createSignal, For, Loading, onSettled, Show, type Element } from "solid-js";

import { call, date, errorText, money, platformName, type SavedListing } from "./client.ts";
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

function criteria({ city, minRent, maxRent, keyword, rentalType, bedrooms }: Filters) {
  return [
    city,
    rentalType,
    bedrooms && `${bedrooms} 居室`,
    minRent !== undefined && `月租 ≥ ${money(minRent)}`,
    maxRent !== undefined && `月租 ≤ ${money(maxRent)}`,
    keyword && `包含「${keyword}」`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function Capture(props: {
  preferences: Preferences | null;
  onClose: () => void;
  refresh: () => void;
}) {
  const [url, setUrl] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [apply, setApply] = createSignal(true);
  const city = () => props.preferences?.filters.city;
  const [messages, setMessages] = createSignal<string[]>([]);
  async function run(action: "open" | "collect" | "close") {
    setBusy(true);
    try {
      if (action === "open") {
        const result = await call(action, { url: url().trim() });
        setMessages([result.message]);
      } else if (action === "collect") {
        const { pages, saved } = await call(
          action,
          apply() ? (props.preferences?.filters ?? {}) : {},
        );
        setMessages([
          `本次保存或更新 ${saved} 套房源`,
          ...pages
            .filter((p) => p.state !== "ready")
            .map((p) => `${platformName(p.platform)} · ${p.message}`),
        ]);
        props.refresh();
      } else {
        await call(action, {});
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
      <p>粘贴租房列表网址，或选择{city() ? `${city()}的租房平台` : "示例地址"}。</p>
      <div class="examples">
        <For each={platforms}>
          {(p) => {
            const target = () => {
              const name = city();
              return name ? p.listUrl(name) : p.example;
            };
            return (
              <button type="button" disabled={!target()} onClick={() => setUrl(target() ?? "")}>
                <i class={`dot ${p.id}`} />
                {p.name} · {city() ?? p.city(new URL(p.example))}
              </button>
            );
          }}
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
      <p>在原网站筛选和验证，再回到这里保存已打开的列表。</p>
      <Show when={props.preferences}>
        {(saved) => (
          <div class="preferences">
            {criteria(saved().filters) && (
              <label>
                <input
                  type="checkbox"
                  checked={apply()}
                  onChange={(e) => setApply(e.currentTarget.checked)}
                />
                仅保存符合条件的房源
                <strong>{criteria(saved().filters)}</strong>
              </label>
            )}
            <Show when={saved().publicTransit}>
              {(trips) => (
                <section class="transit">
                  <b>公共交通待评估</b>
                  <For each={trips()}>
                    {(trip) => (
                      <div>
                        {trip.destination}
                        <span>
                          {[
                            trip.priority && `优先级 ${trip.priority}`,
                            trip.maxMinutes && `${trip.maxMinutes} 分钟内`,
                            trip.maxTransfers !== undefined && `换乘 ≤ ${trip.maxTransfers} 次`,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                    )}
                  </For>
                </section>
              )}
            </Show>
            {saved().notes && <div>备注 · {saved().notes}</div>}
          </div>
        )}
      </Show>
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
  const history = createMemo(() => call("history", { url: props.item.url }));

  async function remove() {
    if (!confirm()) {
      setConfirm(true);
      return;
    }
    try {
      await call("remove", { url: props.item.url });
      props.refresh();
      props.onClose();
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(props.item.url);
      setError("");
      setCopied(true);
    } catch {
      setError(`无法自动复制，请手动复制 ${props.item.url}`);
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

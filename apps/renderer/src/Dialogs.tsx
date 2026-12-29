import { Check, Copy, Trash2, X } from "@lucide/solid";
import { createMemo, createSignal, For, Loading, onSettled, type Element } from "solid-js";

import { call, date, errorText, money, platformName, type SavedListing } from "./client.ts";
import { Change } from "./Overview.tsx";

export function Dialog(props: { title: string; onClose: () => void; children: Element }) {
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

export function Details(props: {
  item: SavedListing;
  demo: boolean;
  navigation?: Element;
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
      {props.navigation}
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

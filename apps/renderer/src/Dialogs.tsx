import { ArrowUpRight, Check, Copy, Heart, LoaderCircle, Trash2, X } from "@lucide/solid";
import { savedDetail } from "@rent-sift/platforms";
import { createMemo, createSignal, For, Loading, onSettled, Show, type Element } from "solid-js";

import { call, date, errorText, money, platformName, type SavedListing } from "./client.ts";
import { Change } from "./Overview.tsx";

export function Dialog(props: {
  title: string;
  onClose: () => void;
  lightDismiss?: boolean;
  children: Element;
}) {
  let dialog: HTMLDialogElement | undefined;
  onSettled(() => dialog?.showModal());
  return (
    <dialog
      ref={(element) => {
        dialog = element;
      }}
      onCancel={() => props.onClose()}
      closedby={props.lightDismiss ? "any" : undefined}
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

function CopySource(props: { url: string; error: (message: string) => void }) {
  const [copied, setCopied] = createSignal(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(props.url);
      props.error("");
      setCopied(true);
    } catch {
      props.error(`无法自动复制，请手动复制 ${props.url}`);
    }
  }
  return (
    <button type="button" class="primary" onClick={() => void copy()}>
      {copied() ? <Check /> : <Copy />}
      {copied() ? "已复制" : "复制原始链接"}
    </button>
  );
}

export function Favorite(props: { item: SavedListing; star: (item: SavedListing) => void }) {
  const starred = () => !!props.item.starred;
  return (
    <button
      type="button"
      class={`icon heart ${starred() ? "liked" : ""}`}
      aria-label={starred() ? "取消收藏" : "收藏"}
      aria-pressed={starred() ? "true" : "false"}
      onClick={() => props.star(props.item)}
    >
      <Heart fill={starred() ? "currentColor" : "none"} />
    </button>
  );
}

export function ListingSource(props: {
  item: SavedListing;
  demo: boolean;
  onError?: (message: string) => void;
}) {
  const [pending, setPending] = createSignal(false);
  const [error, setError] = createSignal("");
  const name = () => platformName(props.item.platform);
  const supported = () =>
    !props.demo && savedDetail(props.item.url)?.site.id === props.item.platform;
  async function open(event: MouseEvent) {
    if (event.button > 1) return;
    event.preventDefault();
    if (pending()) return;
    setPending(true);
    try {
      await call("openListing", { url: props.item.url });
      props.onError?.("");
    } catch (e) {
      (props.onError ?? setError)(errorText(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <Show
      when={supported()}
      fallback={
        <span class={`tag ${props.item.platform}`}>
          <i class="dot" />
          {name()}
        </span>
      }
    >
      <a
        class={`source-link ${props.item.platform}`}
        href={props.item.url}
        target="_blank"
        rel="noopener noreferrer"
        title={`在平台浏览器中打开${name()}原页`}
        aria-label={`${name()}原页，在平台浏览器中打开${props.item.title}`}
        aria-busy={pending() ? "true" : undefined}
        onClick={(event) => void open(event)}
        onAuxClick={(event) => void open(event)}
      >
        <i class="dot" />
        {name()}原页
        {pending() ? <LoaderCircle class="spin" /> : <ArrowUpRight />}
      </a>
      <Show when={error()}>
        <Dialog title={name() + "原页"} onClose={() => setError("")}>
          <p role="alert">{error()}</p>
          <div class="actions">
            <CopySource url={props.item.url} error={setError} />
          </div>
        </Dialog>
      </Show>
    </Show>
  );
}

export function Details(props: {
  item: SavedListing;
  demo: boolean;
  navigation?: Element;
  analysis?: Element;
  onClose: () => void;
  refresh: () => void;
}) {
  const [confirm, setConfirm] = createSignal(false);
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

  return (
    <Dialog title="房源详情" onClose={props.onClose} lightDismiss={!!props.analysis}>
      {props.navigation}
      <h3>{props.item.title}</h3>
      <p>
        <ListingSource item={props.item} demo={props.demo} onError={setError} /> · {props.item.city}
        {!props.analysis && " · " + props.item.details}
      </p>
      {props.analysis}
      {props.analysis && (
        <>
          <h4>房源库记录</h4>
          <p>{props.item.details}</p>
        </>
      )}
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
        {!props.demo && <CopySource url={props.item.url} error={setError} />}
      </div>
    </Dialog>
  );
}

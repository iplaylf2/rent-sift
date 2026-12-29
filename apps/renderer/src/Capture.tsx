import {
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
  Globe,
  RefreshCw,
  ShieldCheck,
} from "@lucide/solid";
import type { Desktop } from "@rent-sift/client";
import { type Platform, platforms } from "@rent-sift/platforms";
import type { Filters, Preferences } from "@rent-sift/rentals";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { call, errorText, money, platformName } from "./client.ts";
import { Dialog } from "./Dialogs.tsx";

type Status = Desktop["browserStatus"]["result"];
type Tab = Status["tabs"][number];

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

function describe(tabs: Tab[]) {
  const pending = tabs.find((tab) => tab.state !== "ready");
  const list = tabs.find((tab) => tab.list);
  const signedIn = tabs.some((tab) => tab.account === "signedIn");
  const signedOut = tabs.some((tab) => tab.account === "signedOut");
  const labels = [];
  if (pending) {
    labels.push(pending.state === "rate_limited" ? "平台限流" : "请在原站处理");
  } else {
    if (signedIn && !signedOut) labels.push("已登录");
    if (list) labels.push("列表已打开");
  }
  return {
    caption: labels.join(" · "),
    focus: pending ?? list,
    // A list can still show its old login link after signing in on the city homepage.
    login: !pending && tabs.every((tab) => tab.account === "signedOut") ? tabs[0] : undefined,
    pending: !!pending,
  };
}

function PlatformRow(props: {
  site: Platform;
  city: string | undefined;
  tabs: Tab[];
  busy: boolean;
  open: (url: string, login?: boolean) => void;
  focus: (tab: Tab) => void;
}) {
  const site = props.site;
  const state = createMemo(() => describe(props.tabs.filter((tab) => tab.platform === site.id)));
  const city = () => state().focus?.city ?? props.city ?? site.city(new URL(site.example));
  const target = () => (props.city ? site.listUrl(props.city) : site.example);
  const loginUrl = () => {
    const tab = state().login;
    return tab ? site.listUrl(tab.city ?? city()) : undefined;
  };
  return (
    <section class="source-option" aria-label={site.name}>
      <div>
        <strong>
          <i class={`dot ${site.id}`} />
          {site.name} · {city()}
        </strong>
        <small class={state().pending ? "attention" : ""}>
          {state().caption || URL.parse(target() ?? "")?.hostname || "请使用列表网址"}
        </small>
      </div>
      <Show when={loginUrl()}>
        {(url) => (
          <button
            type="button"
            class="subtle"
            disabled={props.busy}
            onClick={() => props.open(url(), true)}
          >
            登录{site.name}
          </button>
        )}
      </Show>
      <Show
        when={state().focus}
        fallback={
          <button
            type="button"
            disabled={props.busy || !target()}
            onClick={() => props.open(target()!)}
          >
            打开列表
            <ArrowUpRight />
          </button>
        }
      >
        {(tab) => (
          <button type="button" disabled={props.busy} onClick={() => props.focus(tab())}>
            {state().pending ? "回到原站" : "查看列表"}
            <ExternalLink />
          </button>
        )}
      </Show>
    </section>
  );
}

async function end() {
  await call("close", {});
  return ["已结束浏览，保留本机登录资料。"];
}
async function clear() {
  await call("clearLogin", {});
  return ["已清除本机登录资料。"];
}

export function Capture(props: {
  preferences: Preferences | null;
  onClose: () => void;
  refresh: () => void;
}) {
  const [url, setUrl] = createSignal("");
  const [progress, setProgress] = createSignal("");
  const busy = () => !!progress();
  const [apply, setApply] = createSignal(true);
  const [confirm, setConfirm] = createSignal(false);
  const [messages, setMessages] = createSignal<string[]>([]);
  const [status, setStatus] = createSignal<Status>();
  const lists = () => status()?.tabs.filter((tab) => tab.list && tab.state === "ready").length ?? 0;
  let request = 0;

  async function update() {
    const id = ++request;
    try {
      const current = await call("browserStatus", {});
      if (request === id) setStatus(current);
    } catch (e) {
      if (request === id) {
        setStatus(undefined);
        setMessages([errorText(e)]);
      }
    }
  }
  function refresh() {
    setConfirm(false);
    setMessages([]);
    void update();
  }
  onSettled(() => {
    void update();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  });

  async function run(label: string, action: () => Promise<string[]>) {
    setProgress(label);
    setConfirm(false);
    setMessages([]);
    try {
      setMessages(await action());
    } catch (e) {
      setMessages([errorText(e)]);
    } finally {
      await update();
      setProgress("");
    }
  }
  function open(target: string, login = false) {
    void run(login ? "正在打开登录窗口…" : "正在打开列表…", async () => {
      const result = await call("open", { url: target, login });
      return result.state === "ready" ? [] : [result.message];
    });
  }
  function focus(tab: Tab) {
    void run("正在切换窗口…", async () => {
      await call("focus", { id: tab.id });
      return [];
    });
  }
  async function collect() {
    const { pages, saved } = await call(
      "collect",
      apply() ? (props.preferences?.filters ?? {}) : {},
    );
    props.refresh();
    return [
      `已保存或更新 ${saved} 套房源`,
      ...pages
        .filter((p) => p.state !== "ready")
        .map((p) => `${platformName(p.platform)} · ${p.message}`),
    ];
  }
  return (
    <Dialog title="采集房源" onClose={props.onClose}>
      <div class="capture">
        <div class="spread source-heading">
          <span>{status()?.mode === "external" ? "平台浏览器" : "房源平台"}</span>
          <button type="button" class="subtle" disabled={busy()} onClick={refresh}>
            <RefreshCw />
            刷新状态
          </button>
        </div>
        <Show when={status()} fallback={!messages().length && <p>正在检查浏览器…</p>}>
          {(current) => (
            <Show
              when={current().mode !== "external"}
              fallback={
                <section class="occupied">
                  <Globe />
                  <div>
                    <strong>平台浏览器已在其他窗口打开</strong>
                    <p>
                      你可以在原窗口继续浏览。要在这里采集，请先关闭原来的平台浏览器窗口，再点「刷新状态」。已保存的登录资料会保留。
                    </p>
                  </div>
                </section>
              }
            >
              <div class="source-options">
                <For each={platforms}>
                  {(site) => (
                    <PlatformRow
                      site={site}
                      city={props.preferences?.filters.city}
                      tabs={current().tabs}
                      busy={busy()}
                      open={open}
                      focus={focus}
                    />
                  )}
                </For>
              </div>
              <details>
                <summary>
                  <ChevronDown />
                  使用列表网址
                </summary>
                <form
                  class="entry"
                  onSubmit={(e) => {
                    e.preventDefault();
                    open(url().trim());
                  }}
                >
                  <input
                    type="url"
                    aria-label="列表网址"
                    value={url()}
                    onInput={(e) => setUrl(e.currentTarget.value)}
                    required
                    placeholder="粘贴租房列表网址"
                  />
                  <button disabled={busy() || !url().trim()} type="submit">
                    打开网址
                  </button>
                </form>
              </details>
              <Show when={props.preferences}>
                {(saved) => (
                  <div class="preferences">
                    <Show when={criteria(saved().filters)}>
                      {(summary) => (
                        <label>
                          <input
                            type="checkbox"
                            checked={apply()}
                            onChange={(e) => setApply(e.currentTarget.checked)}
                          />
                          仅保存符合条件的房源
                          <strong>{summary()}</strong>
                        </label>
                      )}
                    </Show>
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
                                    trip.maxTransfers !== undefined &&
                                      `换乘 ≤ ${trip.maxTransfers} 次`,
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
              <p class="capture-hint">
                {lists()
                  ? `将保存本窗口已打开的 ${lists()} 个列表中的房源。`
                  : "在原站筛选房源，回到这里再保存。"}
              </p>
            </Show>
          )}
        </Show>
        <output aria-live="polite">
          <For each={busy() ? [progress()] : messages()}>{(message) => <span>{message}</span>}</For>
        </output>
        <Show when={status() && status()?.mode !== "external"}>
          <div class="actions">
            {status()?.mode === "active" ? (
              <button
                type="button"
                disabled={busy()}
                onClick={() => void run("正在结束浏览…", end)}
              >
                结束浏览
              </button>
            ) : status()?.mode === "saved" ? (
              <button
                type="button"
                class="subtle"
                disabled={busy()}
                aria-expanded={confirm() ? "true" : "false"}
                onClick={() => setConfirm(!confirm())}
              >
                <ShieldCheck />
                浏览器资料
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              class="primary"
              disabled={busy() || !lists()}
              onClick={() => void run("正在保存房源…", collect)}
            >
              保存当前房源
            </button>
          </div>
          {confirm() && status()?.mode === "saved" && (
            <div class="clear-profile">
              <p>
                浏览器保留了本机网站资料。清除后，所有平台的登录状态和浏览记录将被移除，房源和偏好会保留。
              </p>
              <button type="button" onClick={() => setConfirm(false)}>
                取消
              </button>
              <button
                type="button"
                class="danger"
                disabled={busy()}
                onClick={() => void run("正在清除浏览器资料…", clear)}
              >
                确认清除全部登录资料
              </button>
            </div>
          )}
        </Show>
      </div>
    </Dialog>
  );
}

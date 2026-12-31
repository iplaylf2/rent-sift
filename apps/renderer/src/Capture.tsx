import {
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
  Globe,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "@lucide/solid";
import type { Desktop } from "@rent-sift/desktop";
import { type Platform, platforms } from "@rent-sift/platforms";
import type { Preferences } from "@rent-sift/rentals";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { call, criteria, errorText, handleAction, platformName } from "./client.ts";
import { Dialog } from "./Dialogs.tsx";

type Status = Desktop["browserStatus"]["result"];
type Tab = Status["tabs"][number];

export function VerificationNotice(props: { check?: () => void; tabs?: Tab[] | undefined }) {
  const [notice, setNotice] = createSignal<Desktop["verification"]["result"]>();
  const [failure, setFailure] = createSignal("");
  const recovered = () => notice()?.recovered.map(platformName).join("、");
  const focus = handleAction(setFailure, async (platform: string) => {
    setFailure("");
    await call("focusVerification", { platform });
  });
  onSettled(() => {
    const title = document.title;
    let active = true;
    let timer: number;
    const read = handleAction(setFailure, async () => {
      const next = await call("verification", {});
      if (!active) return;
      setNotice(next);
      if (
        props.tabs?.some((tab) => tab.verification && next.recovered.includes(tab.platform)) ||
        (!next.external &&
          next.platforms.some(
            (id) => !props.tabs?.some((tab) => tab.platform === id && tab.verification),
          ))
      )
        props.check?.();
      if (!next.platforms.length) setFailure("");
      document.title = next.platforms.length
        ? `待检查 · ${next.platforms.map(platformName).join("、")} · Rent Sift`
        : title;
      timer = window.setTimeout(read, 2000);
    });
    read();
    return () => {
      active = false;
      clearTimeout(timer);
      document.title = title;
    };
  });
  return (
    <>
      <Show when={failure() && !notice()?.platforms.length}>
        <p role="alert">{failure()}</p>
      </Show>
      <Show when={notice()?.platforms.length}>
        <section class="verification" role="alert">
          <ShieldAlert />
          <div>
            <strong>{notice()?.platforms.map(platformName).join("、")} · 检测到验证提示</strong>
            <div>{failure() || "请在原站验证，系统会自动检测恢复状态。"}</div>
          </div>
          <For each={notice()?.platforms}>
            {(platform) => (
              <button
                type="button"
                aria-label={`去验证（${platformName(platform)}）`}
                onClick={() => focus(platform)}
              >
                去验证{(notice()?.platforms.length ?? 0) > 1 && `（${platformName(platform)}）`}{" "}
                <ExternalLink />
              </button>
            )}
          </For>
        </section>
      </Show>
      <Show when={recovered()}>
        <output class="verification">
          <ShieldCheck />
          <div>
            <strong>{recovered()} · 房源页面已恢复</strong>
            <div>{notice()?.external ? "可在发起采集的会话继续。" : "可继续浏览或保存房源。"}</div>
          </div>
        </output>
      </Show>
    </>
  );
}

function describe(site: Platform, pages: Tab[]) {
  const tabs = pages.filter((tab) => tab.platform === site.id);
  const pending = tabs.find((tab) => tab.verification) ?? tabs.find((tab) => tab.state !== "ready");
  if (pending) {
    return {
      focus: pending,
      pending: true,
      caption: pending.message,
    };
  }
  const list = tabs.find((tab) => tab.list);
  const signedIn = tabs.some((tab) => tab.account === "signedIn");
  const signedOut = tabs.some((tab) => tab.account === "signedOut");
  const labels = [];
  if (signedIn && !signedOut) labels.push("已登录");
  if (list) labels.push("列表已打开");
  const city = (list ?? tabs[0])?.city;
  return {
    caption: labels.join(" · "),
    focus: list,
    pending: false,
    // A list can still show its old login link after signing in on the city homepage.
    loginUrl:
      city && tabs.every((tab) => tab.account === "signedOut") ? site.listUrl(city) : undefined,
  };
}

function PlatformRow(props: {
  site: Platform;
  city: string | undefined;
  tabs: Tab[];
  pause: Status["pauses"][number] | undefined;
  confirmResume: (platform: string) => void;
  busy: boolean;
  open: (url: string, login?: boolean) => void;
  focus: (tab: Tab) => void;
}) {
  const site = props.site;
  const state = createMemo(() => describe(site, props.tabs));
  const example = new URL(site.example);
  const target = createMemo(() => {
    if (!props.city) return example;
    const url = site.listUrl(props.city);
    return url ? new URL(url) : undefined;
  });
  const city = () => state().focus?.city ?? props.city ?? site.city(example);
  return (
    <section class="source-option" aria-label={site.name} data-check={state().focus?.verification}>
      <div>
        <strong>
          {state().focus?.verification ? <ShieldAlert /> : <i class={`dot ${site.id}`} />}
          {site.name} · {city()}
          {state().focus?.verification === "visible" && " · 需要验证"}
          {state().focus?.verification === "title" && " · 请核对页面"}
          {state().focus?.verification === "waiting" && " · 等待房源显示"}
        </strong>
        <small
          class={state().pending || props.pause ? "attention" : ""}
          role={state().focus?.verification ? "alert" : undefined}
        >
          {props.pause?.message || state().caption || target()?.hostname || "请使用列表网址"}
          {!!props.pause?.retryAfterSeconds && "处理后点「刷新状态」。"}
        </small>
      </div>
      <Show when={props.pause && !props.pause.retryAfterSeconds}>
        <button type="button" disabled={props.busy} onClick={() => props.confirmResume(site.id)}>
          确认已处理
        </button>
      </Show>
      <Show when={!props.pause && state().loginUrl}>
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
            disabled={props.busy || !!props.pause || !target()}
            onClick={() => {
              const url = target();
              if (url) props.open(url.href);
            }}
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
  showReport: (id: number) => void;
}) {
  const [progress, setProgress] = createSignal("");
  const busy = () => !!progress();
  const [apply, setApply] = createSignal(true);
  const [confirm, setConfirm] = createSignal(false);
  const [messages, setMessages] = createSignal<string[]>([]);
  const [status, setStatus] = createSignal<Status>();
  const lists = () =>
    status()?.tabs.filter(
      (tab, _, tabs) =>
        tab.list &&
        tab.state === "ready" &&
        !status()?.pauses.some((pause) => pause.platform === tab.platform) &&
        !tabs.some((other) => other.platform === tab.platform && other.verification),
    ).length ?? 0;
  const [reportId, setReportId] = createSignal<number | null>(null);
  let request = 0;

  async function update() {
    const id = ++request;
    try {
      const current = await call("browserStatus", {});
      if (request === id) setStatus(current);
    } catch (e) {
      if (request !== id) return;
      setStatus(undefined);
      setMessages([errorText(e)]);
    }
  }
  const fail = (message: string) => setMessages([message]);
  const refresh = handleAction(fail, async () => {
    setConfirm(false);
    setMessages([]);
    await update();
  });
  onSettled(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  });

  const run = handleAction(fail, async (label: string, action: () => Promise<string[]>) => {
    setProgress(label);
    setConfirm(false);
    setMessages([]);
    setReportId(null);
    try {
      setMessages(await action());
    } finally {
      await update();
      setProgress("");
    }
  });
  function confirmResume(platform: string) {
    run("正在解除暂停…", async () => {
      await call("confirmResume", { platform });
      return [`${platformName(platform)} · 已确认处理限流。`];
    });
  }
  function open(target: string, login = false) {
    run(login ? "正在打开登录窗口…" : "正在打开列表…", async () => {
      const result = await call("open", { url: target, login });
      return result.state === "ready" || result.state === "rate_limited" || result.verification
        ? []
        : [result.message];
    });
  }
  function focus(tab: Tab) {
    run("正在切换窗口…", async () => {
      await call("focus", { id: tab.id });
      return [];
    });
  }
  async function collect() {
    const {
      pages,
      saved,
      added,
      reportId: id,
    } = await call("collect", apply() ? (props.preferences?.filters ?? {}) : {});
    setReportId(id);
    const issues = pages
      .filter((p) => p.state !== "ready" && p.state !== "rate_limited" && !p.verification)
      .map((p) => `${platformName(p.platform)} · ${p.message}`);
    if (id === null) return issues;
    props.refresh();
    return [`已保存或更新 ${saved} 套房源 · 新增 ${added} 套`, ...issues];
  }
  return (
    <Dialog title="采集房源" onClose={props.onClose}>
      <div class="capture">
        <VerificationNotice tabs={status()?.tabs} check={refresh} />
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
                    <p>请在原会话采集，或「结束浏览」后刷新。</p>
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
                      pause={current().pauses.find((pause) => pause.platform === site.id)}
                      confirmResume={confirmResume}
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
                    const url = new FormData(e.currentTarget).get("url");
                    if (typeof url === "string") open(url);
                  }}
                >
                  <input
                    name="url"
                    type="url"
                    aria-label="列表网址"
                    required
                    placeholder="粘贴租房列表网址"
                  />
                  <button disabled={busy()} type="submit">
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
                  ? `将从当前 ${lists()} 个列表保存房源。`
                  : "在原站筛选房源，回到这里再保存。"}
              </p>
            </Show>
          )}
        </Show>
        <output aria-live="polite">
          <For each={busy() ? [progress()] : messages()}>{(message) => <span>{message}</span>}</For>
        </output>
        <Show when={reportId()}>
          {(id) => (
            <button type="button" class="subtle" onClick={() => props.showReport(id())}>
              查看本次报告 <ArrowUpRight />
            </button>
          )}
        </Show>
        <Show when={status() && status()?.mode !== "external"}>
          <div class="actions">
            {status()?.mode === "active" ? (
              <button type="button" disabled={busy()} onClick={() => run("正在结束浏览…", end)}>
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
              onClick={() => run("正在保存房源…", collect)}
            >
              保存当前房源
            </button>
          </div>
          {confirm() && status()?.mode === "saved" && (
            <div class="clear-profile">
              <p>清除所有平台的登录资料和浏览记录，保留房源和偏好。</p>
              <button type="button" onClick={() => setConfirm(false)}>
                取消
              </button>
              <button
                type="button"
                class="danger"
                disabled={busy()}
                onClick={() => run("正在清除浏览器资料…", clear)}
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

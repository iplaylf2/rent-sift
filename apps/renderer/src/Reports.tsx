import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileText,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Trash2,
} from "@lucide/solid";
import type { Desktop } from "@rent-sift/client";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { call, date, errorText, type SavedListing } from "./client.ts";
import { Dialog } from "./Dialogs.tsx";
import { ReportReader, type Reading } from "./ReportReader.tsx";

type Archive = Desktop["reports"]["result"];
type Report = NonNullable<Archive["report"]>;
type Entry = Archive["history"][number];
const labels = { all: "全部", analysis: "找房分析", capture: "采集记录" };
const kinds = ["all", "analysis", "capture"] as const;

// Reading state belongs to this window. Demo and real reports can have identical IDs.
export class ReportSession {
  current?: number;
  live = true;
  kind: keyof typeof labels = "analysis";
  query = "";
  listTop = 0;
  detail = false;
  expanded = false;
  positions = new Map<number, Reading>();

  position(id: number) {
    const current = this.positions.get(id) ?? {};
    this.positions.set(id, current);
    return current;
  }
}

function ReportLabel(props: { entry: Pick<Entry, "kind"> }) {
  return (
    <span class={`report-kind ${props.entry.kind}`}>
      {props.entry.kind === "capture" ? <ClipboardList /> : <FileText />}
      {labels[props.entry.kind]}
    </span>
  );
}

export function Reports(props: {
  id?: number | undefined;
  session: ReportSession;
  demo: boolean;
  refreshCatalog: () => void;
}) {
  const session = props.session;
  const [archive, setArchive] = createSignal<Archive>();
  const [query, setQuery] = createSignal(session.query);
  const [kind, setKind] = createSignal(session.kind);
  const [detail, setDetail] = createSignal(
    session.detail || !!props.id || matchMedia("(min-width: 861px)").matches,
  );
  const [expanded, setExpanded] = createSignal(session.expanded);
  const [versionsOpen, setVersionsOpen] = createSignal(false);
  const [error, setError] = createSignal("");
  const [deleting, setDeleting] = createSignal<Report>();
  const history = () => archive()?.history ?? [];
  const report = () => archive()?.report;
  const latest = createMemo(() => history().find((entry) => entry.series === report()?.series));
  const earlier = () => latest()?.id !== report()?.id;
  const snapshots = createMemo(() => history().flatMap((entry) => [entry, ...entry.versions]));
  const ids = createMemo(() => new Map(snapshots().map((entry) => [entry.id, entry])));
  const byId = () => /^#\d+$/.test(query().trim());
  const filtered = createMemo(() => {
    const term = query().trim().toLowerCase();
    return (byId() ? snapshots() : history()).filter(
      (entry) =>
        (kind() === "all" || kind() === entry.kind) &&
        (String(entry.id) === term.replace(/^#/, "") ||
          (!byId() && entry.title.toLowerCase().includes(term))),
    );
  });
  const active = () => (byId() ? report()?.id : latest()?.id);
  const index = () => filtered().findIndex((entry) => entry.id === active());
  let list: HTMLDivElement | undefined;
  let article: HTMLElement | undefined;
  let request = 0;

  function expand(value: boolean) {
    session.expanded = value;
    setExpanded(value);
  }

  function filter(value: string, category: keyof typeof labels) {
    session.query = value;
    session.kind = category;
    setQuery(value);
    setKind(category);
    session.listTop = 0;
    if (list) list.scrollTop = 0;
  }
  function revealCurrent(focus = false) {
    const button = list?.querySelector<HTMLButtonElement>('[aria-current="true"]');
    if (focus) button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  }
  async function load(id?: number, activate = false, follow = false) {
    const token = ++request;
    try {
      const result = await call("reports", id ? { id } : {});
      if (token !== request) return;
      const first = !archive();
      const head = result.history.find((entry) => entry.series === result.report?.series);
      if (follow && head && head.id !== result.report?.id) {
        void load(head.id);
        return;
      }
      session.live = head?.id === result.report?.id;
      if (first && !session.current && result.report) {
        if (result.report.kind === "capture") filter("", "all");
        else if (result.history.filter((entry) => entry.kind === "analysis").length === 1) {
          expand(true);
          setDetail(true);
          session.detail = true;
        }
      }
      const switched = session.current !== result.report?.id;
      if (result.report) session.current = result.report.id;
      else delete session.current;
      setError("");
      setArchive(result);
      if (activate) {
        session.detail = true;
        setDetail(true);
      }
      requestAnimationFrame(() => {
        if (token !== request) return;
        if (first && list) list.scrollTop = session.listTop;
        if (switched || activate) revealCurrent();
        if (activate && (!list?.clientWidth || expanded())) article?.focus({ preventScroll: true });
      });
    } catch (e) {
      if (token === request) setError(errorText(e));
    }
  }
  function reload() {
    void load(session.current, false, session.live);
  }
  function open(id: number) {
    setVersionsOpen(false);
    if (
      !filtered().some(
        (entry) => entry.id === id || (!byId() && entry.series === ids().get(id)?.series),
      )
    )
      filter("", "all");
    void load(id, true);
  }
  function back() {
    session.detail = false;
    setDetail(false);
    expand(false);
    requestAnimationFrame(() => revealCurrent(true));
  }
  onSettled(() => {
    if (props.id) open(props.id);
    else reload();
    window.addEventListener("focus", reload);
    return () => {
      request++;
      window.removeEventListener("focus", reload);
    };
  });
  function changed() {
    props.refreshCatalog();
    reload();
  }
  async function star(item: SavedListing) {
    try {
      await call("star", { url: item.url, starred: !item.starred });
      changed();
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function remove(entry: Report) {
    const remaining = filtered().filter((other) => other.id !== entry.id);
    const next =
      (earlier() ? latest() : latest()?.versions[0]) ??
      remaining[Math.max(0, index())] ??
      remaining.at(-1);
    try {
      await call("deleteReport", { id: entry.id });
      session.positions.delete(entry.id);
      setDeleting(undefined);
      if (!next || byId()) filter("", next?.kind ?? "all");
      await load(next?.id);
    } catch (e) {
      setError(errorText(e));
      setDeleting(undefined);
    }
  }
  return (
    <div class="reports" data-detail={detail()} data-expanded={expanded()}>
      {error() && (
        <p role="alert">
          {error()}{" "}
          <button type="button" onClick={reload}>
            刷新报告
          </button>
        </p>
      )}
      <Show when={archive()} fallback={!error() && <p class="blank">正在读取报告…</p>}>
        <Show
          when={report()}
          fallback={
            <section class="box no-report">
              <FileText />
              <h2>还没有找房报告</h2>
              <p>
                保存列表后，这里会显示本次筛选结果。也可以让外部 Agent
                对比库中房源，把建议保存在这里。
              </p>
              <button type="button" onClick={reload}>
                <RefreshCw />
                刷新报告
              </button>
            </section>
          }
        >
          {(current) => (
            <div class="report-panes">
              <aside class="box report-index" aria-label="报告列表">
                <div class="index-tools">
                  <div class="spread">
                    <h1>
                      找房报告 <span>{filtered().length}</span>
                    </h1>
                    <button
                      type="button"
                      class="icon"
                      aria-label="刷新报告"
                      title="刷新报告"
                      onClick={reload}
                    >
                      <RefreshCw />
                    </button>
                  </div>
                  <label class="search">
                    <Search />
                    <input
                      type="search"
                      value={query()}
                      aria-label="搜索报告"
                      placeholder="搜索标题或报告编号"
                      onInput={(e) => filter(e.currentTarget.value, kind())}
                    />
                  </label>
                  <fieldset class="report-types" aria-label="报告类型">
                    <For each={kinds}>
                      {(type) => (
                        <button
                          type="button"
                          aria-pressed={kind() === type ? "true" : "false"}
                          onClick={() => filter(query(), type)}
                        >
                          {labels[type]}
                        </button>
                      )}
                    </For>
                  </fieldset>
                </div>
                <div
                  class="report-entries"
                  ref={(el) => {
                    list = el;
                  }}
                  onScroll={(e) => {
                    session.listTop = e.currentTarget.scrollTop;
                  }}
                >
                  <For
                    each={filtered()}
                    keyed={(entry) => entry.id}
                    fallback={
                      <div class="blank">
                        没有匹配的报告
                        <button type="button" class="subtle" onClick={() => filter("", "all")}>
                          清空筛选
                        </button>
                      </div>
                    }
                  >
                    {(entry) => (
                      <button
                        type="button"
                        class="report-entry"
                        aria-current={entry().id === active() ? "true" : undefined}
                        onClick={() => open(entry().id)}
                      >
                        <span class="entry-meta">
                          <ReportLabel entry={entry()} />
                          <time>
                            {new Date(entry().created).getFullYear() !== new Date().getFullYear() &&
                              new Date(entry().created).getFullYear() + "/"}
                            {date(entry().created)}
                          </time>
                        </span>
                        <strong>{entry().title}</strong>
                        <span class="entry-info">
                          #{entry().id} · {entry().size} 条房源
                          {!("versions" in entry()) && " · 历史版本"}
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </aside>
              <article
                class="box report-reader"
                aria-label="报告正文"
                ref={(el) => {
                  article = el;
                }}
                tabindex={-1}
              >
                <div class="report-bar">
                  <button type="button" class="back" onClick={back}>
                    <ArrowLeft />
                    报告列表
                  </button>
                  <button
                    type="button"
                    class="icon layout-toggle"
                    aria-label={expanded() ? "展开报告列表" : "收起报告列表"}
                    title={expanded() ? "展开报告列表" : "收起报告列表"}
                    onClick={() => expand(!expanded())}
                  >
                    {expanded() ? <PanelLeftOpen /> : <PanelLeftClose />}
                  </button>
                  <Show when={earlier()} fallback={<ReportLabel entry={current()} />}>
                    <button type="button" class="subtle latest" onClick={() => open(latest()!.id)}>
                      回到最新版
                    </button>
                  </Show>
                  <span class="report-number">#{current().id}</span>
                  <time>
                    {new Date(current().created).getFullYear()}/{date(current().created)}
                  </time>
                  <div class="report-actions">
                    <Show when={latest()?.versions.length}>
                      <button
                        type="button"
                        class="versions"
                        aria-label="历史版本"
                        title="历史版本"
                        onClick={() => setVersionsOpen(true)}
                      >
                        <History />
                        <span>历史版本</span>
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="icon reader-refresh"
                      aria-label="刷新报告"
                      title="刷新报告"
                      onClick={reload}
                    >
                      <RefreshCw />
                    </button>
                    <Show when={filtered().length > 1}>
                      <button
                        type="button"
                        class="icon"
                        aria-label="上一份报告"
                        title="上一份报告"
                        disabled={index() <= 0}
                        onClick={() => open(filtered()[index() - 1]!.id)}
                      >
                        <ChevronLeft />
                      </button>
                      <button
                        type="button"
                        class="icon"
                        aria-label="下一份报告"
                        title="下一份报告"
                        disabled={index() < 0 || index() >= filtered().length - 1}
                        onClick={() => open(filtered()[index() + 1]!.id)}
                      >
                        <ChevronRight />
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="icon delete-report"
                      aria-label={latest()?.versions.length ? "删除此版本" : "删除报告"}
                      title={latest()?.versions.length ? "删除此版本" : "删除报告"}
                      onClick={() => setDeleting(current())}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
                <Show when={current().id} keyed>
                  {(id) => (
                    <ReportReader
                      report={current()}
                      position={session.position(id)}
                      ids={ids()}
                      open={open}
                      demo={props.demo}
                      refresh={changed}
                      star={(item) => void star(item)}
                    />
                  )}
                </Show>
              </article>
            </div>
          )}
        </Show>
      </Show>
      <Show when={versionsOpen() && latest()}>
        {(head) => (
          <Dialog title="历史版本" onClose={() => setVersionsOpen(false)}>
            <div class="version-list">
              <For each={[head(), ...head().versions]}>
                {(item) => (
                  <button
                    type="button"
                    class="report-entry"
                    aria-current={item.id === report()?.id ? "true" : undefined}
                    onClick={() => open(item.id)}
                  >
                    <span class="entry-info">
                      {item.id === head().id && "最新版 · "}
                      {date(item.created)} · #{item.id} · {item.size} 条房源
                    </span>
                    <strong>{item.title}</strong>
                  </button>
                )}
              </For>
            </div>
          </Dialog>
        )}
      </Show>
      <Show when={deleting()} keyed>
        {(item) => (
          <Dialog
            title={latest()?.versions.length ? "删除此版本" : "删除报告"}
            onClose={() => setDeleting(undefined)}
          >
            <p>
              删除「{item.title}」后无法恢复。
              {latest()?.versions.length
                ? "其他版本和房源都会保留。"
                : "房源、收藏和租金记录都会保留。"}
            </p>
            <div class="actions">
              <button type="button" onClick={() => setDeleting(undefined)}>
                取消
              </button>
              <button type="button" class="danger" onClick={() => void remove(item)}>
                {latest()?.versions.length ? "确认删除此版本" : "确认删除报告"}
              </button>
            </div>
          </Dialog>
        )}
      </Show>
    </div>
  );
}

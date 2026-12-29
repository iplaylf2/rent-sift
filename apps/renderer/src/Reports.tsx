import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileText,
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
  kind: keyof typeof labels = "all";
  query = "";
  listTop = 0;
  detail = false;
  positions = new Map<number, Reading>();

  position(id: number) {
    const current = this.positions.get(id) ?? {};
    this.positions.set(id, current);
    return current;
  }
}

function ReportLabel(props: { entry: Entry }) {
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
  const [expanded, setExpanded] = createSignal(false);
  const [error, setError] = createSignal("");
  const [deleting, setDeleting] = createSignal<Report>();
  const history = () => archive()?.history ?? [];
  const report = () => archive()?.report;
  const ids = createMemo(() => new Set(history().map((entry) => entry.id)));
  const filtered = createMemo(() => {
    const term = query().trim().toLowerCase();
    return history().filter(
      (entry) =>
        (kind() === "all" || kind() === entry.kind) &&
        (!term ||
          entry.title.toLowerCase().includes(term) ||
          String(entry.id) === term.replace(/^#/, "")),
    );
  });
  const index = () => filtered().findIndex((entry) => entry.id === report()?.id);
  let list: HTMLDivElement | undefined;
  let article: HTMLElement | undefined;
  let request = 0;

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
  async function load(id?: number, activate = false) {
    const token = ++request;
    try {
      const result = await call("reports", id ? { id } : {});
      if (token !== request) return;
      const first = !archive();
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
    void load(session.current);
  }
  function open(id: number) {
    if (!filtered().some((entry) => entry.id === id)) filter("", "all");
    void load(id, true);
  }
  function back() {
    session.detail = false;
    setDetail(false);
    setExpanded(false);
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
    const next = remaining[Math.max(0, index())] ?? remaining.at(-1);
    try {
      await call("deleteReport", { id: entry.id });
      session.positions.delete(entry.id);
      setDeleting(undefined);
      if (!next) filter("", "all");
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
                      找房报告{" "}
                      <span>
                        {filtered().length !== history().length && filtered().length + " / "}
                        {history().length}
                      </span>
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
                        aria-current={entry().id === current().id ? "true" : undefined}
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
                    onClick={() => setExpanded(!expanded())}
                  >
                    {expanded() ? <PanelLeftOpen /> : <PanelLeftClose />}
                  </button>
                  <ReportLabel entry={current()} />
                  <span class="report-number">#{current().id}</span>
                  <time>
                    {new Date(current().created).getFullYear()}/{date(current().created)}
                  </time>
                  <div class="report-actions">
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
                    <button
                      type="button"
                      class="icon delete-report"
                      aria-label="删除报告"
                      title="删除报告"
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
      <Show when={deleting()} keyed>
        {(item) => (
          <Dialog title="删除报告" onClose={() => setDeleting(undefined)}>
            <p>删除「{item.title}」后无法恢复。房源、收藏和租金记录都会保留。</p>
            <div class="actions">
              <button type="button" onClick={() => setDeleting(undefined)}>
                取消
              </button>
              <button type="button" class="danger" onClick={() => void remove(item)}>
                确认删除报告
              </button>
            </div>
          </Dialog>
        )}
      </Show>
    </div>
  );
}

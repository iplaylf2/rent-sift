import {
  ArrowUpDown,
  ChevronRight,
  ClipboardList,
  FileText,
  Heart,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "@lucide/solid";
import type { Desktop } from "@rent-sift/client";
import { createDeferred, createSignal, For, onSettled, refresh, Show } from "solid-js";

import {
  call,
  criteria,
  date,
  errorText,
  money,
  platformName,
  type SavedListing,
} from "./client.ts";
import { Details, Dialog } from "./Dialogs.tsx";

type Report = NonNullable<Desktop["reports"]["result"]["report"]>;
type Capture = NonNullable<Report["capture"]>;

function Receipt(props: { data: Capture }) {
  const stats = () => props.data;
  const total = () => stats().pages.reduce((n, page) => n + page.count, 0);
  return (
    <div class="receipt">
      <div class="counts">
        <span>
          识别 <b>{total()}</b>
        </span>
        <span>
          重复 <b>{stats().duplicates}</b>
        </span>
        <span>
          不符合条件 <b>{total() - stats().duplicates - stats().matched}</b>
        </span>
        <span>
          匹配 <b>{stats().matched}</b>
        </span>
        <span>
          读取及筛选 <b>{stats().readMs} ms</b>
        </span>
      </div>
      <p>
        {criteria(stats().filters) || "未限定筛选条件"} · 耗时不含开网页、等待验证及写入数据库。
      </p>
      <div class="outcomes">
        <For each={stats().pages}>
          {(page) => (
            <span class={page.state === "ready" ? "" : "issue"}>
              {platformName(page.platform)} ·{" "}
              {page.state === "ready" ? `识别 ${page.count} 套` : page.message}
            </span>
          )}
        </For>
      </div>
    </div>
  );
}

function Comparison(props: {
  report: Report;
  select: (item: SavedListing) => void;
  star: (item: SavedListing) => void;
}) {
  const [low, setLow] = createSignal(false);
  const [limit, setLimit] = createSignal(20);
  const items = () => props.report.items;
  const ranked = () => {
    const rows = items().map((row, index) => ({ ...row, rank: index + 1 }));
    if (low()) rows.sort((a, b) => (a.rent ?? Infinity) - (b.rent ?? Infinity));
    return rows.slice(0, limit());
  };
  const removed = () => props.report.size - items().length;
  const collected = () => !!props.report.capture;
  return (
    <section class="box comparison" aria-label="房源对比">
      <div class="list-top">
        <h2>
          {collected() ? "本次保存" : "候选对比"}
          <span>{items().length}</span>
        </h2>
        <Show when={items().length > 1}>
          <button
            type="button"
            class="subtle"
            aria-pressed={low() ? "true" : "false"}
            onClick={() => setLow(!low())}
          >
            <ArrowUpDown />{" "}
            {low() ? (collected() ? "恢复采集顺序" : "恢复推荐顺序") : "按月租从低到高"}
          </button>
        </Show>
      </div>
      <Show when={removed() > 0}>
        <p class="notice">有 {removed()} 套已移出房源库。报告结论保留生成时的内容。</p>
      </Show>
      <Show when={items().length} fallback={<p class="blank">这份报告没有可查看的房源</p>}>
        <div class="compare-row compare-labels" aria-hidden="true">
          <span>房源与来源</span>
          <span>当时月租</span>
          <span>{collected() ? "列表信息（当前）" : "入选理由"}</span>
          <span>{collected() ? "房源库更新" : "待核实与取舍"}</span>
          <span>收藏</span>
        </div>
        <For each={ranked()}>
          {(row) => (
            <div class="compare-row">
              <div class="property">
                <span class="rank">{String(row.rank).padStart(2, "0")}</span>
                <div>
                  <button type="button" class="listing" onClick={() => props.select(row.listing)}>
                    {row.listing.title} <ChevronRight />
                  </button>
                  <small>
                    {platformName(row.listing.platform)} · {row.listing.city}
                  </small>
                </div>
              </div>
              <div class="quote">
                <b class="price">{money(row.rent)}</b>
                <Show when={row.rent !== row.listing.monthlyRent}>
                  <small>现为 {money(row.listing.monthlyRent)}</small>
                </Show>
              </div>
              <p>{row.reason ?? (row.listing.details || "暂无描述")}</p>
              <p class="caution">{row.caution ?? date(row.listing.lastSeen)}</p>
              <button
                type="button"
                class={`icon heart ${row.listing.starred ? "liked" : ""}`}
                aria-label={row.listing.starred ? "取消收藏" : "收藏"}
                aria-pressed={row.listing.starred ? "true" : "false"}
                onClick={() => props.star(row.listing)}
              >
                <Heart fill={row.listing.starred ? "currentColor" : "none"} />
              </button>
            </div>
          )}
        </For>
        <Show when={items().length > limit()}>
          <button type="button" class="more" onClick={() => setLimit(limit() + 20)}>
            显示更多房源
          </button>
        </Show>
      </Show>
    </section>
  );
}

export function Reports(props: {
  id?: number | undefined;
  demo: boolean;
  refreshCatalog: () => void;
}) {
  const [id, setId] = createSignal(props.id);
  const [error, setError] = createSignal("");
  const [selected, setSelected] = createSignal<SavedListing>();
  const [deleting, setDeleting] = createSignal<Report>();
  const data = createDeferred(() => call("reports", id() ? { id: id()! } : {}));
  function reload() {
    refresh(data).catch((e) => setError(errorText(e)));
  }
  onSettled(() => {
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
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
  async function remove(report: Report) {
    try {
      await call("deleteReport", { id: report.id });
      setDeleting(undefined);
      if (id() === undefined) reload();
      else setId(undefined);
    } catch (e) {
      setError(errorText(e));
      setDeleting(undefined);
    }
  }
  return (
    <div class="reports">
      <section class="heading">
        <h1>找房报告</h1>
        <div class="filters">
          <Show when={data().history.length}>
            <label class="select">
              <ClipboardList />
              <select
                aria-label="报告历史"
                value={data().report?.id}
                onChange={(e) => setId(Number(e.currentTarget.value))}
              >
                <For each={data().history}>
                  {(entry) => (
                    <option value={entry.id}>
                      {new Date(entry.created).getFullYear()}/{date(entry.created)} · {entry.title}{" "}
                      #{entry.id}
                    </option>
                  )}
                </For>
              </select>
            </label>
          </Show>
          <button type="button" class="icon" aria-label="刷新报告" onClick={reload}>
            <RefreshCw />
          </button>
        </div>
      </section>
      {error() && <p role="alert">{error()}</p>}
      <Show
        when={data().report}
        fallback={
          <section class="box no-report">
            <FileText />
            <h2>还没有找房报告</h2>
            <p>
              保存列表后，这里会显示本次筛选结果。也可以让外部 Agent
              对比库中房源，把建议保存在这里。
            </p>
          </section>
        }
      >
        {(report) => (
          <>
            <section class="box findings">
              <div class="spread">
                <div class="label">
                  <FileText /> {report().capture ? "采集记录" : "找房分析"} ·{" "}
                  {date(report().created)}
                </div>
                <button
                  type="button"
                  class="icon"
                  title="删除报告"
                  aria-label="删除报告"
                  onClick={() => setDeleting(report())}
                >
                  <Trash2 />
                </button>
              </div>
              <h2>{report().title}</h2>
              <p class="conclusion">{report().summary}</p>
              <Show when={report().capture}>{(stats) => <Receipt data={stats()} />}</Show>
              <p class="basis">
                <TriangleAlert />
                {report().caveat}
              </p>
            </section>
            <Show when={report().id} keyed>
              {(_id) => (
                <Comparison
                  report={report()}
                  select={setSelected}
                  star={(item) => void star(item)}
                />
              )}
            </Show>
          </>
        )}
      </Show>
      <Show when={selected()} keyed>
        {(item) => (
          <Details
            item={item}
            demo={props.demo}
            onClose={() => setSelected(undefined)}
            refresh={changed}
          />
        )}
      </Show>
      <Show when={deleting()} keyed>
        {(report) => (
          <Dialog title="删除报告" onClose={() => setDeleting(undefined)}>
            <p>删除「{report.title}」后无法恢复。房源、收藏和租金记录都会保留。</p>
            <div class="actions">
              <button type="button" onClick={() => setDeleting(undefined)}>
                取消
              </button>
              <button type="button" class="danger" onClick={() => void remove(report)}>
                确认删除报告
              </button>
            </div>
          </Dialog>
        )}
      </Show>
    </div>
  );
}

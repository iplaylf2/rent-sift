import {
  ArrowUpDown,
  ArrowUpToLine,
  ChevronLeft,
  ChevronRight,
  Heart,
  Info,
  Search,
} from "@lucide/solid";
import type { Desktop } from "@rent-sift/client";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { criteria, date, money, platformName, type SavedListing } from "./client.ts";
import { Details, ListingSource } from "./Dialogs.tsx";

type Report = NonNullable<Desktop["reports"]["result"]["report"]>;
type Capture = NonNullable<Report["capture"]>;

export type Reading = {
  top?: number;
  query?: string;
  low?: boolean;
  limit?: number;
};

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

type ReaderProps = {
  report: Report;
  position: Reading;
  demo: boolean;
  refresh: () => void;
  star: (item: SavedListing) => void;
};

function sharedCaution({ items, size }: Report) {
  const note = items[0]?.caution?.trim();
  if (!note || size < 2 || size !== items.length) return undefined;
  return items.every((item) => item.caution?.trim() === note) ? note : undefined;
}

function Comparison(props: ReaderProps & { shared: string | undefined; toTop: () => void }) {
  const position = props.position;
  const [query, setQuery] = createSignal(position.query ?? "");
  const [low, setLow] = createSignal(position.low ?? false);
  const [limit, setLimit] = createSignal(position.limit ?? 20);
  const [selected, setSelected] = createSignal<string>();
  const items = () => props.report.items;
  const collected = () => !!props.report.capture;
  const removed = () => props.report.size - items().length;
  const matches = createMemo(() => {
    const needle = query().trim().toLowerCase();
    const rows = items()
      .map((item, index) => ({ ...item, rank: index + 1, caution: item.caution?.trim() }))
      .filter(
        ({ listing, rent, reason, caution }) =>
          !needle ||
          [
            listing.title,
            listing.city,
            platformName(listing.platform),
            rent,
            reason ?? listing.details,
            caution,
          ]
            .join(" ")
            .toLowerCase()
            .includes(needle),
      );
    if (low()) rows.sort((a, b) => (a.rent ?? Infinity) - (b.rent ?? Infinity));
    // Only consecutive results can share a local note. Count the whole run before pagination.
    let group: { id: string; count: number; text: string } | undefined;
    return rows.map((row) => {
      const text = row.caution;
      if (!text || text === props.shared || text === row.reason?.trim()) {
        group = undefined;
        return { ...row, note: undefined, describedBy: undefined };
      }
      if (group?.text === text) {
        group.count++;
        return { ...row, note: undefined, describedBy: group.id };
      }
      group = { id: `note-${row.rank}`, count: 1, text };
      return { ...row, note: group, describedBy: undefined };
    });
  });
  const index = () => matches().findIndex((row) => row.listing.url === selected());
  let section: HTMLElement | undefined;
  function startResults() {
    const reader = section?.parentElement;
    if (reader && section && reader.scrollTop > section.offsetTop)
      reader.scrollTop = section.offsetTop;
  }
  function more() {
    position.limit = limit() + 20;
    setLimit(position.limit);
  }
  function move(step: number) {
    const next = index() + step;
    if (next >= limit()) more();
    setSelected(matches()[next]?.listing.url);
  }
  function close() {
    const button = section?.querySelectorAll<HTMLButtonElement>(".listing")[index()];
    setSelected(undefined);
    requestAnimationFrame(() => {
      button?.focus({ preventScroll: true });
      button?.closest(".compare-row")?.scrollIntoView({ block: "nearest" });
    });
  }

  return (
    <section
      class="comparison"
      aria-label="房源对比"
      ref={(el) => {
        section = el;
      }}
    >
      <div class="compare-tools">
        <h3>
          {collected() ? "本次保存" : "候选对比"}{" "}
          <span aria-live="polite">
            {matches().length}
            {query().trim() && " / " + items().length}
          </span>
        </h3>
        <Show when={items().length > 1}>
          <label class="search">
            <Search />
            <input
              type="search"
              aria-label="搜索报告内房源"
              placeholder="搜房源或关键词"
              value={query()}
              onInput={(event) => {
                position.query = event.currentTarget.value;
                setQuery(position.query);
                startResults();
              }}
            />
          </label>
          <button
            type="button"
            class="order"
            aria-pressed={low() ? "true" : "false"}
            onClick={() => {
              position.low = !low();
              setLow(position.low);
              startResults();
            }}
          >
            <ArrowUpDown />
            {low() ? (collected() ? "恢复采集顺序" : "恢复推荐顺序") : "按月租从低到高"}
          </button>
        </Show>
        <button
          type="button"
          class="icon"
          aria-label="回到报告开头"
          title="回到报告开头"
          onClick={props.toTop}
        >
          <ArrowUpToLine />
        </button>
      </div>
      <Show when={removed() > 0}>
        <p class="notice">有 {removed()} 套已移出房源库。报告结论保留生成时的内容。</p>
      </Show>
      <ol class="candidates">
        <For
          each={matches().slice(0, limit())}
          keyed={(row) => row.listing.url}
          fallback={
            <li class="blank">
              {items().length ? "没有匹配的房源，试试其他关键词" : "这份报告没有可查看的房源"}
            </li>
          }
        >
          {(row) => (
            <li class="compare-row" aria-describedby={row().describedBy}>
              {(row().note?.count ?? 0) > 1 && (
                <p class="group-note" id={row().note?.id}>
                  <strong>以下 {row().note?.count} 套</strong>
                  {row().caution}
                </p>
              )}
              <div class="property">
                <span
                  class="rank"
                  title={row().describedBy ? row().caution : collected() ? "采集顺序" : "推荐顺序"}
                >
                  {String(row().rank).padStart(2, "0")}
                </span>
                <button
                  type="button"
                  class="listing"
                  title="查看房源详情和租金记录"
                  onClick={() => setSelected(row().listing.url)}
                >
                  {row().listing.title} <ChevronRight />
                </button>
                <div class="source-name">
                  <ListingSource item={row().listing} demo={props.demo} />
                  <span>{row().listing.city}</span>
                </div>
                <div class="quote" title="报告生成时的挂牌月租">
                  <span>挂牌 </span>
                  <b class="price">{money(row().rent)}</b>
                  {row().rent !== null && <span> / 月</span>}
                  <Show when={row().rent !== row().listing.monthlyRent}>
                    <small>现为 {money(row().listing.monthlyRent)}</small>
                  </Show>
                </div>
                <button
                  type="button"
                  class={`icon heart ${row().listing.starred ? "liked" : ""}`}
                  aria-label={row().listing.starred ? "取消收藏" : "收藏"}
                  aria-pressed={row().listing.starred ? "true" : "false"}
                  onClick={() => props.star(row().listing)}
                >
                  <Heart fill={row().listing.starred ? "currentColor" : "none"} />
                </button>
              </div>
              <p class="reason">{row().reason ?? (row().listing.details || "暂无描述")}</p>
              {row().note?.count === 1 && <p class="caution">{row().caution}</p>}
              {collected() && row().listing.lastSeen > props.report.created && (
                <p class="updated">房源库更新于 {date(row().listing.lastSeen)}</p>
              )}
            </li>
          )}
        </For>
      </ol>
      <Show when={matches().length > limit()}>
        <button type="button" class="more" onClick={more}>
          显示更多房源（剩余 {matches().length - limit()} 条）
        </button>
      </Show>
      <Show when={matches()[index()]?.listing} keyed>
        {(listing) => (
          <Details
            item={listing}
            demo={props.demo}
            onClose={close}
            refresh={props.refresh}
            navigation={
              matches().length > 1 && (
                <div class="candidate-nav">
                  <button type="button" disabled={index() === 0} onClick={() => move(-1)}>
                    <ChevronLeft />
                    上一套
                  </button>
                  <span>
                    {index() + 1} / {matches().length}
                  </span>
                  <button
                    type="button"
                    disabled={index() === matches().length - 1}
                    onClick={() => move(1)}
                  >
                    下一套
                    <ChevronRight />
                  </button>
                </div>
              )
            }
          />
        )}
      </Show>
    </section>
  );
}

export function ReportReader(
  props: ReaderProps & {
    ids: ReadonlyMap<number, Pick<Report, "size" | "series">>;
    open: (id: number) => void;
  },
) {
  const position = props.position;
  const shared = createMemo(() => sharedCaution(props.report));
  const basis = () => {
    const note = shared();
    const { caveat, summary } = props.report;
    return note && note !== caveat.trim() && note !== summary.trim()
      ? caveat + "\n" + note
      : caveat;
  };
  let reader: HTMLDivElement | undefined;
  onSettled(() => {
    if (reader) reader.scrollTop = position.top ?? 0;
  });
  return (
    <div
      class="report-body"
      ref={(el) => {
        reader = el;
      }}
      onScroll={(e) => {
        position.top = e.currentTarget.scrollTop;
      }}
    >
      <section class="findings">
        <h2>{props.report.title}</h2>
        <time>
          {new Date(props.report.created).getFullYear()}/{date(props.report.created)}
        </time>
        <p class="conclusion">
          <For each={props.report.summary.split(/(报告\s*#\d+)/g)}>
            {(text) => {
              const id = Number(text.match(/^报告\s*#(\d+)$/)?.[1]);
              const reference = () => props.ids.get(id);
              return (
                <Show when={id !== props.report.id && props.ids.has(id)} fallback={text}>
                  <button type="button" class="report-reference" onClick={() => props.open(id)}>
                    {reference()?.series === props.report.series &&
                    reference()!.size > props.report.size
                      ? `${reference()!.size} 套房源明细`
                      : text}
                  </button>
                </Show>
              );
            }}
          </For>
        </p>
        <Show when={props.report.capture}>{(stats) => <Receipt data={stats()} />}</Show>
        <p class="basis">
          <Info />
          {basis()}
        </p>
      </section>
      <Comparison
        report={props.report}
        shared={shared()}
        position={position}
        demo={props.demo}
        refresh={props.refresh}
        star={props.star}
        toTop={() => reader?.scrollTo({ top: 0 })}
      />
    </div>
  );
}

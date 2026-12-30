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

import { buttonLabel, criteria, date, money, platformName, type SavedListing } from "./client.ts";
import { costs } from "./costs.ts";
import { DecisionDetails, DecisionRow } from "./DecisionRow.tsx";
import { Details, ListingSource } from "./Dialogs.tsx";

type Report = NonNullable<Desktop["reports"]["result"]["report"]>;
type Capture = NonNullable<Report["capture"]>;

export type Reading = {
  top?: number;
  query?: string;
  low?: boolean;
  order?: string;
  filter?: string;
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
      <p>{criteria(stats().filters) || "未限定筛选条件"}</p>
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
  const [order, setOrder] = createSignal(position.order ?? "rank");
  const [filter, setFilter] = createSignal(position.filter ?? "all");
  const [selected, setSelected] = createSignal<string>();
  const items = () => props.report.items;
  const collected = () => !!props.report.capture;
  const detailed = () => items().some((item) => item.terms);
  const sources = createMemo(() => {
    const counts = new Map<string, number>();
    for (const { listing } of items()) {
      const { platform } = listing;
      counts.set(platform, (counts.get(platform) ?? 0) + 1);
    }
    return [...counts];
  });
  const removed = () => props.report.size - items().length;
  const matches = createMemo(() => {
    const needle = query().trim().toLowerCase();
    const rows = items()
      .map((item, index) => ({
        ...item,
        cost: costs(item.rent, item.terms),
        rank: index + 1,
        caution: item.caution?.trim(),
      }))
      .filter(({ terms, listing }) => {
        if (filter().startsWith("platform:")) return filter() === "platform:" + listing.platform;
        if (filter() === "short") return terms?.shortlist;
        if (filter() === "direct")
          return terms?.transfers === 0 && terms.station && terms.destination;
        if (filter() === "starred") return listing.starred;
        return true;
      })
      .filter(
        ({ listing, rent, reason, caution, terms, cost }) =>
          !needle ||
          [
            listing.title,
            listing.city,
            platformName(listing.platform),
            rent,
            reason ?? listing.details,
            terms?.station,
            terms?.destination,
            terms?.route,
            terms?.available,
            terms?.floor,
            terms?.area,
            cost.monthly,
            cost.annual,
            cost.upfront,
            caution,
          ]
            .join(" ")
            .toLowerCase()
            .includes(needle),
      );
    function sortValue(row: (typeof rows)[number]) {
      switch (order()) {
        case "rent":
          return row.rent;
        case "monthly":
          return row.cost.monthly;
        case "annual":
          return row.cost.annual;
        case "upfront":
          return row.cost.upfront;
        case "station":
          return row.terms?.meters;
        default:
          return row.rank;
      }
    }
    function minimum({ cost }: (typeof rows)[number]) {
      const key = order();
      if ((key === "annual" || key === "upfront") && "minimum" in cost)
        return cost.minimum[key] ?? Infinity;
      return Infinity;
    }
    if (detailed() && order() !== "rank")
      rows.sort(
        (a, b) =>
          (sortValue(a) ?? Infinity) - (sortValue(b) ?? Infinity) || minimum(a) - minimum(b),
      );
    if (low()) rows.sort((a, b) => (a.rent ?? Infinity) - (b.rent ?? Infinity));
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
    const button = section?.querySelectorAll<HTMLButtonElement>(
      detailed() ? ".open-choice" : ".listing",
    )[index()];
    setSelected(undefined);
    requestAnimationFrame(() => {
      button?.focus({ preventScroll: true });
      const row = button?.closest("li");
      const toolbar = section?.querySelector(".compare-tools");
      if (!row || !toolbar) return;
      const offset = row.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom;
      if (offset < 0) section?.parentElement?.scrollBy(0, offset);
      else row.scrollIntoView({ block: "nearest" });
    });
  }

  return (
    <section
      data-detailed={detailed() || undefined}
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
            {(query().trim() || filter() !== "all") && " / " + items().length}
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
          <Show when={detailed()}>
            <select
              aria-label="筛选候选"
              value={filter()}
              onChange={(e) => {
                position.filter = e.currentTarget.value;
                setFilter(position.filter);
                startResults();
              }}
            >
              <option value="all">全部候选</option>
              <For each={sources()}>
                {([platform, count]) => (
                  <option value={"platform:" + platform}>
                    {platformName(platform)} · {count}
                  </option>
                )}
              </For>
              <option value="short">优先约看</option>
              <option value="direct">只看直达</option>
              <option value="starred">只看收藏</option>
            </select>
            <select
              aria-label="对比排序"
              value={order()}
              onChange={(e) => {
                position.order = e.currentTarget.value;
                setOrder(position.order);
                startResults();
              }}
            >
              <option value="rank">推荐顺序</option>
              <option value="rent">挂牌价最低</option>
              <option value="monthly">月支出最低</option>
              <option value="annual">首年最省</option>
              <option value="upfront">签约准备最少</option>
              <option value="station">挂牌站距最短</option>
            </select>
          </Show>
          <Show when={!detailed()}>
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
        </Show>
        <button type="button" class="icon" {...buttonLabel("回到报告开头")} onClick={props.toTop}>
          <ArrowUpToLine />
        </button>
        <Show when={detailed()}>
          <div class="decision-head">
            <span>房源 · 点击看详情</span>
            <span>挂牌 / 月支出</span>
            <span>首年总额</span>
            <span>签约准备</span>
            <span>上车站 → 目的地 / 入住</span>
          </div>
        </Show>
      </div>
      <Show when={removed() > 0}>
        <p class="notice">有 {removed()} 套已移出房源库。报告结论保留生成时的内容。</p>
      </Show>
      <ol class="candidates">
        <For
          each={matches().slice(0, limit())}
          keyed={(row) => row.listing.url}
          fallback={<li class="blank">{items().length ? "没有匹配的房源" : "暂无房源"}</li>}
        >
          {(row) => (
            <Show
              when={!detailed()}
              fallback={
                <DecisionRow
                  item={row()}
                  current={selected() === row().listing.url}
                  demo={props.demo}
                  star={props.star}
                  details={() => setSelected(row().listing.url)}
                />
              }
            >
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
                    title={
                      row().describedBy ? row().caution : collected() ? "采集顺序" : "推荐顺序"
                    }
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
                <Show when={row().reason ?? row().listing.details}>
                  {(text) => <p class="reason">{text()}</p>}
                </Show>
                {row().note?.count === 1 && <p class="caution">{row().caution}</p>}
                {collected() && row().listing.lastSeen > props.report.created && (
                  <p class="updated">房源库更新于 {date(row().listing.lastSeen)}</p>
                )}
              </li>
            </Show>
          )}
        </For>
      </ol>
      <Show when={matches().length > limit()}>
        <button type="button" class="more" onClick={more}>
          显示更多房源（剩余 {matches().length - limit()} 条）
        </button>
      </Show>
      <Show when={matches()[index()]} keyed>
        {(row) => (
          <Details
            item={row.listing}
            analysis={detailed() && <DecisionDetails item={row} />}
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
              return (
                <Show when={id !== props.report.id && props.ids.get(id)} fallback={text}>
                  {(reference) => (
                    <button type="button" class="report-reference" onClick={() => props.open(id)}>
                      {reference().series === props.report.series &&
                      reference().size > props.report.size
                        ? `${reference().size} 套房源明细`
                        : text}
                    </button>
                  )}
                </Show>
              );
            }}
          </For>
        </p>
        <Show when={props.report.capture}>{(stats) => <Receipt data={stats()} />}</Show>
        <Show
          when={props.report.items.some((item) => item.terms)}
          fallback={
            <p class="basis">
              <Info />
              {basis()}
            </p>
          }
        >
          <details class="method">
            <summary>费用算法、通勤依据与筛选范围</summary>
            <p>
              月支出按挂牌租金加每月固定附加费计算。首年按 12
              个月加一次中介费估算，不计可退押金。签约准备按首期月数预付租金和月费，另加押金、中介费。缺少部分费用时，≥
              表示已知费用小计。按首年或签约费用排序时，先排完整报价，再按已知小计排序。实际账单以合同为准。
            </p>
            <p>{basis()}</p>
          </details>
        </Show>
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

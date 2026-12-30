import { ChevronRight, Heart } from "@lucide/solid";
import type { Desktop } from "@rent-sift/client";
import { Show } from "solid-js";

import { money, type SavedListing } from "./client.ts";
import type { costs } from "./costs.ts";
import { ListingSource } from "./Dialogs.tsx";

type Item = NonNullable<Desktop["reports"]["result"]["report"]>["items"][number];
type Decision = Omit<Item, "caution"> & {
  caution: string | undefined;
  cost: ReturnType<typeof costs>;
};

function estimate(cost: Decision["cost"], key: "annual" | "upfront") {
  const minimum = "minimum" in cost ? cost.minimum[key] : undefined;
  return minimum == null ? money(cost[key]) : "≥" + money(minimum);
}

function Commute(props: { item: Decision }) {
  const facts = () => props.item.terms;
  const itinerary = () => {
    const { station, destination, route, transfers, rideMinutes } = facts() ?? {};
    if (!station || !destination) return undefined;
    const line =
      route ??
      (transfers === undefined ? undefined : transfers === 0 ? "直达" : `换乘 ${transfers} 次`);
    return [line, rideMinutes !== undefined && `乘车约 ${rideMinutes} 分钟`]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <span class="transit-plan">
      <strong>
        <span>{facts()?.station ?? "上车站未记录"}</span> →{" "}
        <span>{facts()?.destination ?? "目的地未记录"}</span>
      </strong>
      <Show when={itinerary()}>{(text) => <small>{text()}</small>}</Show>
      <small>
        {facts()?.station &&
          facts()?.meters !== undefined &&
          "挂牌站距 " + facts()?.meters + " 米 · "}
        {facts()?.available ?? "入住待核"}
      </small>
    </span>
  );
}

export function DecisionRow(props: {
  item: Decision;
  current: boolean;
  demo: boolean;
  star: (listing: SavedListing) => void;
  details: () => void;
}) {
  const listing = () => props.item.listing;
  const facts = () => props.item.terms;
  const name = () =>
    listing()
      .title.replace(/^(整租|合租)·/, "")
      .replace(/(?:\s+|·)\d+室.*$/, "");
  const starred = () => !!listing().starred;
  const highlights = () =>
    [facts()?.area && facts()?.area + "㎡", facts()?.floor].filter(Boolean).join(" · ");
  return (
    <li class="decision" aria-current={props.current ? "true" : undefined}>
      <div class="home-name">
        <button type="button" class="open-choice" aria-haspopup="dialog" onClick={props.details}>
          <strong>{name()}</strong>
          {facts()?.shortlist && <em>先看</em>}
          <ChevronRight />
        </button>
        <small>{highlights() || listing().city}</small>
        <ListingSource item={listing()} demo={props.demo} />
      </div>
      <span class="due">
        <b>{money(props.item.rent)}</b>
        <small>月支出 {money(props.item.cost.monthly)}</small>
      </span>
      <span class="annual">
        <b>{estimate(props.item.cost, "annual")}</b>
        <small>
          {facts()?.brokerFee === undefined
            ? "中介费待核"
            : facts()?.brokerFee === 0
              ? "无中介费"
              : "中介 " + money(facts()?.brokerFee ?? null)}
        </small>
      </span>
      <span class="upfront">
        <b>{estimate(props.item.cost, "upfront")}</b>
        <small>含押金 {money(facts()?.deposit ?? null)}</small>
      </span>
      <Commute item={props.item} />
      <button
        type="button"
        class={`icon heart ${starred() ? "liked" : ""}`}
        aria-label={starred() ? "取消收藏" : "收藏"}
        aria-pressed={starred() ? "true" : "false"}
        onClick={() => props.star(listing())}
      >
        <Heart fill={starred() ? "currentColor" : "none"} />
      </button>
    </li>
  );
}

export function DecisionDetails(props: { item: Decision }) {
  const facts = () => props.item.terms;
  return (
    <section class="assessment" aria-label="报告分析">
      <Commute item={props.item} />
      {facts()?.station && facts()?.destination && facts()?.rideMinutes !== undefined && (
        <small>乘车时间仅计车内时长，不含步行和等车。</small>
      )}
      <Show when={props.item.reason}>{(text) => <p>{text()}</p>}</Show>
      <Show when={props.item.caution}>
        {(text) => (
          <p class="check-item">
            <strong>待核实</strong>
            {text()}
          </p>
        )}
      </Show>
      <h4>报告费用明细</h4>
      <dl>
        <div>
          <dt>挂牌月租</dt>
          <dd>{money(props.item.rent)}</dd>
        </div>
        <div>
          <dt>月附加费</dt>
          <dd>{money(facts()?.monthlyFee ?? null)}</dd>
        </div>
        <div>
          <dt>月支出</dt>
          <dd>{money(props.item.cost.monthly)}</dd>
        </div>
        <div>
          <dt>押金</dt>
          <dd>{money(facts()?.deposit ?? null)}</dd>
        </div>
        <div>
          <dt>中介费</dt>
          <dd>{money(facts()?.brokerFee ?? null)}</dd>
        </div>
        <div>
          <dt>首期</dt>
          <dd>{facts()?.paymentMonths ? facts()?.paymentMonths + " 个月" : "待核"}</dd>
        </div>
        <div>
          <dt>签约准备</dt>
          <dd>{estimate(props.item.cost, "upfront")}</dd>
        </div>
        <div>
          <dt>首年总额</dt>
          <dd>{estimate(props.item.cost, "annual")}</dd>
        </div>
        <div>
          <dt>首年月均</dt>
          <dd>{money(props.item.cost.annual === null ? null : props.item.cost.annual / 12)}</dd>
        </div>
      </dl>
      {"minimum" in props.item.cost && <small>≥ 仅计入已知费用，未披露的收费待核实。</small>}
      {props.item.listing.monthlyRent !== props.item.rent && (
        <p>现挂牌 {money(props.item.listing.monthlyRent)}，以上按报告当时报价计算。</p>
      )}
    </section>
  );
}

import { Check, ChevronDown, Copy, Heart } from "@lucide/solid";
import type { Desktop } from "@rent-sift/client";
import { createSignal, Show } from "solid-js";

import { money, platformName, type SavedListing } from "./client.ts";
import type { costs } from "./costs.ts";
import { ListingSource } from "./Dialogs.tsx";

type Item = NonNullable<Desktop["reports"]["result"]["report"]>["items"][number];

function Question(props: { text: string }) {
  const [status, setStatus] = createSignal<"idle" | "copied" | "manual">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(props.text);
      setStatus("copied");
    } catch {
      setStatus("manual");
    }
  }
  return (
    <div class="ask">
      <p>{props.text}</p>
      <button type="button" onClick={() => void copy()}>
        {status() === "copied" ? <Check /> : <Copy />}
        {status() === "copied" ? "已复制" : status() === "manual" ? "请手动复制" : "复制问询"}
      </button>
    </div>
  );
}

export function DecisionRow(props: {
  item: Omit<Item, "caution"> & { caution: string | undefined; cost: ReturnType<typeof costs> };
  demo: boolean;
  star: (listing: SavedListing) => void;
  details: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const listing = () => props.item.listing;
  const facts = () => props.item.terms;
  const name = () =>
    listing()
      .title.replace(/^(整租|合租)·/, "")
      .replace(/(?:\s+|·)\d+室.*$/, "");
  const starred = () => !!listing().starred;
  const highlights = () =>
    [facts()?.area && facts()?.area + "㎡", facts()?.floor].filter(Boolean).join(" · ");
  const estimate = (key: "annual" | "upfront") => {
    const cost = props.item.cost;
    const minimum = "minimum" in cost ? cost.minimum[key] : undefined;
    return minimum == null ? money(cost[key]) : "≥" + money(minimum);
  };
  const ride = () => facts()?.rideMinutes;
  return (
    <li class="decision" data-open={open() || undefined}>
      <div class="decision-grid">
        <button
          type="button"
          class="expand-choice"
          aria-expanded={open() ? "true" : "false"}
          onClick={() => setOpen(!open())}
        >
          <span class="home-name">
            <ChevronDown />
            <span>
              <strong>{name()}</strong>
              {facts()?.shortlist && <em>先看</em>}
              <small>
                {platformName(listing().platform)} · {highlights() || listing().city}
              </small>
            </span>
          </span>
          <span class="due">
            <b>{money(props.item.rent)}</b>
            <small>月支出 {money(props.item.cost.monthly)}</small>
          </span>
          <span class="annual">
            <b>{estimate("annual")}</b>
            <small>
              {facts()?.brokerFee === undefined
                ? "中介费待核"
                : facts()?.brokerFee === 0
                  ? "无中介费"
                  : "中介 " + money(facts()?.brokerFee ?? null)}
            </small>
          </span>
          <span class="upfront">
            <b>{estimate("upfront")}</b>
            <small>含押金 {money(facts()?.deposit ?? null)}</small>
          </span>
          <span class="transit-plan">
            <strong>
              {facts()?.station ?? "站点待核"}{" "}
              {facts()?.meters !== undefined && facts()?.meters + " 米"}
            </strong>
            <small>
              {facts()?.route ?? "路线待核"}
              {ride() !== undefined && " · 车上约 " + ride() + " 分"}
            </small>
            <small>{facts()?.available ?? "入住待核"}</small>
          </span>
        </button>
        <button
          type="button"
          class={`icon heart ${starred() ? "liked" : ""}`}
          aria-label={starred() ? "取消收藏" : "收藏"}
          aria-pressed={starred() ? "true" : "false"}
          onClick={() => props.star(listing())}
        >
          <Heart fill={starred() ? "currentColor" : "none"} />
        </button>
      </div>
      <Show when={facts()?.shortlist || open()}>
        <p class="verdict">{props.item.reason ?? listing().details}</p>
      </Show>
      <Show when={open()}>
        <div class="choice-details">
          <Show when={props.item.caution}>
            <p class="check-item">{props.item.caution}</p>
          </Show>
          <div class="breakdown">
            <span>挂牌 {money(props.item.rent)}</span>
            <span>月附加费 {money(facts()?.monthlyFee ?? null)}</span>
            <span>首期 {facts()?.paymentMonths ? facts()?.paymentMonths + " 个月" : "待核"}</span>
            <Show when={props.item.cost.annual}>
              {(annual) => <span>首年月均 {money(annual() / 12)}</span>}
            </Show>
            {listing().monthlyRent !== props.item.rent && (
              <strong>现挂牌 {money(listing().monthlyRent)}，上表按报告当时报价</strong>
            )}
          </div>
          <Show when={facts()?.question}>{(text) => <Question text={text()} />}</Show>
          <div class="choice-links">
            <ListingSource item={listing()} demo={props.demo} />
            <button type="button" class="subtle listing" onClick={props.details}>
              查看详情与租金记录
            </button>
          </div>
        </div>
      </Show>
    </li>
  );
}

import { ArrowDown, ArrowUp } from "@lucide/solid";
import { For, createMemo } from "solid-js";

import { money, platformName, type Report, type SavedListing } from "./client.ts";

export function CityArt() {
  return (
    <svg class="city-art" aria-hidden="true" viewBox="0 0 220 155" fill="none">
      <defs>
        <pattern id="windows" width="12" height="14" patternUnits="userSpaceOnUse">
          <path d="M2 10V4h4v6z" fill="#8b75f5" opacity=".48" />
        </pattern>
        <pattern id="lines" width="7" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 0v4" stroke="#8b75f5" stroke-width="2" opacity=".6" />
        </pattern>
      </defs>
      <circle cx="152" cy="78" r="65" fill="#dbd1ff" />
      <path d="m67 100 38-17 24 9v65H67" fill="#c5b8ff" />
      <path d="m109 155 1-100 51-28v128" fill="#f5f2ff" />
      <path d="m110 155 1-100 51-28v128" fill="url(#windows)" />
      <path d="M161 27l29 14v114h-29z" fill="#a28df5" />
      <path d="m180 155 1-86 39-20v106" fill="#edeaff" />
      <path d="m180 155 1-86 39-20v106" fill="url(#lines)" />
      <path d="m54 155 1-38 54-19 35 14v43" fill="#f2efff" />
      <path d="m109 98 35 14v43h-35" fill="#ae9af8" />
      <path d="M51 139l51-15m-51 4 51-16m-51 38 51-14" stroke="#c1b4ff" stroke-width="4" />
      <path d="m136 155 1-22 43-19 39 13v28" fill="#d3c8ff" />
      <path d="m180 114 39 13v28h-39" fill="#b4a4fb" />
    </svg>
  );
}

export function Overview(props: { report: Report }) {
  const metrics = () => props.report.metrics;
  const bins = createMemo(() => {
    const { step, buckets } = props.report;
    const first = buckets[0];
    const last = buckets.at(-1);
    if (!first || !last) return [];
    const count = (last.start - first.start) / step + 1;
    const max = Math.max(...buckets.map((b) => b.total));
    return Array.from({ length: count }, (_, i) => {
      const amount = first.start + i * step;
      const n = buckets.find((b) => b.start === amount)?.total ?? 0;
      const label = `${money(amount)} 至 ${money(amount + step)} 以下 · ${n} 套`;
      return { amount, n, label, max };
    });
  });
  return (
    <section class="overview" aria-label="租金统计">
      <article class="median box">
        <CityArt />
        <h2>月租中位数</h2>
        <div class="big">
          {money(metrics().median)}
          <small> / 月</small>
        </div>
        <div class="range">
          最低 {money(metrics().lowest)}
          <br />
          最高 {money(metrics().highest)}
        </div>
        <span>
          已标价 {metrics().priced} / {metrics().total} 套
        </span>
      </article>
      <article class="distribution box">
        <div class="spread">
          <h2>月租分布</h2>
          <span>每档 {money(props.report.step)}</span>
        </div>
        {metrics().priced ? (
          <div class="bars">
            <For each={bins()}>
              {({ amount, n, label, max }) => (
                <div class="bin" title={label}>
                  <div
                    class={n === max ? "bar peak" : "bar"}
                    style={{ height: `${(n / max) * 100}%` }}
                  >
                    <b>{n || ""}</b>
                  </div>
                  <span>{amount >= 10000 ? `${amount / 1000}k` : amount}</span>
                </div>
              )}
            </For>
          </div>
        ) : (
          <p class="blank">暂无明确月租</p>
        )}
      </article>
      <article class="source box">
        <div class="spread">
          <h2>平台对比</h2>
          <span>月租中位数</span>
        </div>
        <div class="source-list">
          <For each={props.report.sources} fallback={<p class="blank">没有匹配的房源</p>}>
            {(s) => (
              <div class="source-row">
                <div class="spread">
                  <strong>
                    <i class={`dot ${s.platform}`} />
                    {platformName(s.platform)} <span>{s.total} 套</span>
                  </strong>
                  <b>{money(s.median)}</b>
                </div>
                <div
                  class="track"
                  title={`占房源总数 ${Math.round((s.total / metrics().total) * 100)}%`}
                >
                  <div
                    class={s.platform}
                    style={{ width: `${(s.total / metrics().total) * 100}%` }}
                  />
                </div>
              </div>
            )}
          </For>
        </div>
      </article>
    </section>
  );
}

export function Change(props: { item: SavedListing }) {
  const diff = () => {
    const { monthlyRent, previousRent } = props.item;
    return monthlyRent !== null && previousRent !== null ? monthlyRent - previousRent : 0;
  };
  return (
    <strong class={diff() === 0 ? "muted" : diff() < 0 ? "down" : "up"}>
      {diff() !== 0 ? (
        <>
          {diff() < 0 ? <ArrowDown size={14} /> : <ArrowUp size={14} />}
          {money(Math.abs(diff()))}
        </>
      ) : (
        "—"
      )}
    </strong>
  );
}

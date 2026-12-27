import type { Search as Query, Report, SavedListing } from "@rent-sift/catalog";
import { platforms } from "@rent-sift/rentals";
import {
  ArrowDownWideNarrow,
  Building2,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  Database,
  Heart,
  House,
  LayoutGrid,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TrendingDown,
} from "lucide-preact";
import { type ComponentChildren, render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { call, date, errorText, money, platformName } from "./client.ts";
import { Capture, Details } from "./Dialogs.tsx";
import { Change, CityArt, Overview } from "./Overview.tsx";

type Summary = Report & { demo: boolean };
function Select({
  icon,
  label,
  value,
  onChange,
  children,
}: {
  icon: ComponentChildren;
  label: string;
  value?: string | undefined;
  onChange: (v: string) => void;
  children: ComponentChildren;
}) {
  return (
    <label class="select">
      {icon}
      <select
        aria-label={label}
        value={value ?? ""}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {children}
      </select>
      <ChevronDown size={14} />
    </label>
  );
}

function App() {
  const [report, setReport] = useState<Summary>();
  const [query, setQuery] = useState<Query>({});
  const [selected, setSelected] = useState<SavedListing>();
  const [capture, setCapture] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const serial = useRef(0);

  async function refresh() {
    const id = ++serial.current;
    setLoading(true);
    try {
      const keyword = query.keyword?.trim() || undefined;
      const next = await call<Summary>({ action: "search", query: { ...query, keyword } });
      if (id === serial.current) {
        setReport(next);
        setError("");
      }
    } catch (e) {
      if (id === serial.current) setError(errorText(e));
    } finally {
      if (id === serial.current) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
    const focus = () => void refresh();
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [query]);

  function filter(changes: Query) {
    setQuery({ ...query, page: 1, ...changes });
  }
  async function demo(enabled: boolean) {
    try {
      await call({ action: "demo", enabled });
      setQuery({});
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function star(item: SavedListing) {
    try {
      await call({ action: "star", url: item.url, starred: !item.starred });
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }
  const mode = query.starred ? "我的收藏" : query.reduced ? "降价房源" : "全部房源";
  const empty = report && !report.cities.length;
  const add = () => setCapture(true);
  return (
    <>
      <header>
        <div class="shell top">
          <div class="brand">
            <span>
              <House size={22} stroke-width={2.4} />
            </span>
            Rent Sift
          </div>
          <nav>
            {(
              [
                ["全部房源", LayoutGrid],
                ["我的收藏", Heart],
                ["降价房源", TrendingDown],
              ] as const
            ).map(([name, Icon]) => (
              <button
                type="button"
                key={name}
                class={mode === name ? "active" : ""}
                onClick={() =>
                  filter({ starred: name === "我的收藏", reduced: name === "降价房源" })
                }
              >
                <Icon />
                {name}
              </button>
            ))}
          </nav>
          <div class="tools">
            {report?.demo ? (
              <button type="button" class="demo" onClick={() => demo(false)}>
                示例数据 · 退出
              </button>
            ) : (
              <>
                <span class="local">
                  <Database />
                  本地存储
                </span>
                <button type="button" class="primary" onClick={add}>
                  <Plus />
                  采集房源
                </button>
              </>
            )}
          </div>
        </div>
      </header>
      <main class="shell">
        {error && (
          <p role="alert">
            {error}{" "}
            <button type="button" onClick={refresh}>
              重试
            </button>
          </p>
        )}
        {empty ? (
          <section class="welcome box">
            <CityArt />
            <div>
              <span class="label">
                <Database />
                本地房源库
              </span>
              <h1>从第一套房源开始</h1>
              <p>
                在浏览器里筛选房源，保存后比较不同平台的月租，
                <br />
                跟踪收藏房源的价格变化。数据保存在这台设备上。
              </p>
              <div class="entry">
                <button type="button" class="primary" onClick={add}>
                  <CirclePlus />
                  采集房源
                </button>
                <button type="button" onClick={() => demo(true)}>
                  浏览示例
                </button>
                <button type="button" class="icon" aria-label="刷新" onClick={refresh}>
                  <RefreshCw />
                </button>
              </div>
            </div>
          </section>
        ) : (
          report && (
            <>
              <section class="heading">
                <div>
                  <h1>{mode}</h1>
                  <span>
                    {report.metrics.cityCount > 1 && `汇总 ${report.metrics.cityCount} 个城市 · `}
                    {report.metrics.latest
                      ? `最近采集 ${date(report.metrics.latest)}`
                      : "本地房源库"}
                  </span>
                </div>
                <div class="filters">
                  <Select
                    label="城市"
                    icon={<MapPin />}
                    value={query.city}
                    onChange={(city) => filter({ city: city || undefined })}
                  >
                    <option value="">全部城市</option>
                    {report.cities.map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </Select>
                  <Select
                    label="平台"
                    icon={<Building2 />}
                    value={query.platform}
                    onChange={(platform) => filter({ platform: platform || undefined })}
                  >
                    <option value="">全部平台</option>
                    {platforms.map((site) => (
                      <option value={site.id} key={site.id}>
                        {site.name}
                      </option>
                    ))}
                  </Select>
                  <label class="budget">
                    <SlidersHorizontal />
                    <input
                      aria-label="月租上限"
                      type="number"
                      min="1"
                      value={query.maxRent ?? ""}
                      placeholder="月租上限"
                      onInput={(e) =>
                        filter({
                          maxRent:
                            e.currentTarget.valueAsNumber > 0
                              ? e.currentTarget.valueAsNumber
                              : undefined,
                        })
                      }
                    />
                    <span>元</span>
                  </label>
                  <button
                    type="button"
                    class="icon"
                    aria-label="刷新"
                    title="刷新本地数据"
                    onClick={refresh}
                  >
                    <RefreshCw class={loading ? "spin" : ""} />
                  </button>
                </div>
              </section>
              <Overview report={report} />
              <section class="box results">
                <div class="list-top">
                  <h2>
                    <ChartNoAxesColumn />
                    房源列表 <span>{report.metrics.total}</span>
                  </h2>
                  <div class="filters">
                    <label class="search">
                      <Search />
                      <input
                        aria-label="搜索房源"
                        type="search"
                        placeholder="搜索小区、地铁、户型…"
                        value={query.keyword ?? ""}
                        onInput={(e) => filter({ keyword: e.currentTarget.value || undefined })}
                      />
                    </label>
                    <Select
                      label="排序"
                      icon={<ArrowDownWideNarrow />}
                      value={query.order ?? "recent"}
                      onChange={(value) => filter({ order: value as Query["order"] })}
                    >
                      <option value="recent">最近采集</option>
                      <option value="low">租金从低到高</option>
                      <option value="high">租金从高到低</option>
                    </Select>
                  </div>
                </div>
                <div class="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>房源信息</th>
                        <th>平台</th>
                        <th>月租（元）</th>
                        <th>较上次报价</th>
                        <th>最近采集</th>
                        <th>收藏</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.items.map((item) => (
                        <tr key={item.url}>
                          <td>
                            <button type="button" class="listing" onClick={() => setSelected(item)}>
                              <strong>{item.title}</strong>
                              <small>
                                {item.city} · {item.details}
                              </small>
                            </button>
                          </td>
                          <td>
                            <span class={`tag ${item.platform}`}>
                              <i class="dot" />
                              {platformName(item.platform)}
                            </span>
                          </td>
                          <td class="price">{money(item.monthlyRent)}</td>
                          <td>
                            <Change item={item} />
                          </td>
                          <td>{date(item.lastSeen)}</td>
                          <td>
                            <button
                              type="button"
                              class={`icon heart ${item.starred ? "liked" : ""}`}
                              aria-label={item.starred ? "取消收藏" : "收藏"}
                              aria-pressed={!!item.starred}
                              onClick={() => star(item)}
                            >
                              <Heart fill={item.starred ? "currentColor" : "none"} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {report.items.length === 0 ? (
                  <div class="blank">
                    没有匹配的房源{" "}
                    <button type="button" onClick={() => setQuery({})}>
                      查看全部
                    </button>
                  </div>
                ) : (
                  <footer>
                    <span>共 {report.metrics.total} 套 · 按详情链接去重</span>
                    <div class="filters">
                      <button
                        type="button"
                        class="icon"
                        disabled={report.page === 1}
                        onClick={() => filter({ page: report.page - 1 })}
                        aria-label="上一页"
                      >
                        <ChevronLeft />
                      </button>
                      {report.page} / {report.pageCount}
                      <button
                        type="button"
                        class="icon"
                        disabled={report.page === report.pageCount}
                        onClick={() => filter({ page: report.page + 1 })}
                        aria-label="下一页"
                      >
                        <ChevronRight />
                      </button>
                    </div>
                  </footer>
                )}
              </section>
            </>
          )
        )}
      </main>
      {capture && <Capture onClose={() => setCapture(false)} refresh={refresh} />}
      {selected && (
        <Details
          item={selected}
          demo={!!report?.demo}
          onClose={() => setSelected(undefined)}
          refresh={refresh}
        />
      )}
    </>
  );
}

render(<App />, document.getElementById("app") as HTMLElement);

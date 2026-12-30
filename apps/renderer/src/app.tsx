import {
  ArrowDownWideNarrow,
  Building2,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  Database,
  Download,
  FileText,
  Heart,
  House,
  LayoutGrid,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TrendingDown,
  Upload,
} from "@lucide/solid";
import { render } from "@solidjs/web";
import {
  createDeferred,
  createSignal,
  Errored,
  For,
  isPending,
  Loading,
  onSettled,
  refresh,
  Show,
  type Element,
} from "solid-js";

import { Capture, VerificationNotice } from "./Capture.tsx";
import {
  call,
  date,
  errorText,
  money,
  platformName,
  type Query,
  type SavedListing,
} from "./client.ts";
import { Details, ListingSource } from "./Dialogs.tsx";
import { Change, CityArt, Overview } from "./Overview.tsx";
import { PreferenceEditor } from "./PreferenceEditor.tsx";
import { Reports, ReportSession } from "./Reports.tsx";
import { ExportListings, ImportListings } from "./Sharing.tsx";

const tabs = {
  all: { name: "全部房源", icon: LayoutGrid },
  starred: { name: "我的收藏", icon: Heart },
  reduced: { name: "降价房源", icon: TrendingDown },
} as const;

function Select(props: {
  icon: Element;
  label: string;
  value?: string | undefined;
  onChange: (v: string) => void;
  children: Element;
}) {
  return (
    <label class="select">
      {props.icon}
      <select
        aria-label={props.label}
        value={props.value ?? ""}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        {props.children}
      </select>
      <ChevronDown size={14} />
    </label>
  );
}

function App() {
  const [query, setQuery] = createSignal<Query>({});
  const [reports, setReports] = createSignal<"latest" | number>();
  let reportSession = new ReportSession();
  const [selected, setSelected] = createSignal<SavedListing>();
  const [dialog, setDialog] = createSignal<"capture" | "preferences" | "import" | "export">();
  const [error, setError] = createSignal("");
  const search = () => {
    const { keyword, ...filters } = query();
    return keyword?.trim() ? { ...filters, keyword } : filters;
  };
  const report = createDeferred(() => call("search", search()));
  const reload = () => {
    refresh(report).catch((reason) => setError(errorText(reason)));
  };
  onSettled(() => {
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  });

  function filter<K extends keyof Query>(key: K, value: Query[K]) {
    setQuery((current) => {
      const next: Query = { ...current, page: 1 };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  }
  async function demo(enabled: boolean) {
    try {
      await call("demo", { enabled });
      reportSession = new ReportSession();
      setError("");
      setReports(undefined);
      setQuery({});
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function star(item: SavedListing) {
    try {
      await call("star", { url: item.url, starred: !item.starred });
      setError("");
      reload();
    } catch (e) {
      setError(errorText(e));
    }
  }
  const mode = () => (query().starred ? "starred" : query().reduced ? "reduced" : "all");
  const add = () => setDialog("capture");
  const dismiss = () => setDialog(undefined);
  const importButton = () => (
    <button type="button" onClick={() => setDialog("import")}>
      <Upload />
      导入房源
    </button>
  );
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
            <For each={Object.entries(tabs)}>
              {([key, { name, icon: Icon }]) => (
                <button
                  type="button"
                  class={!reports() && mode() === key ? "active" : ""}
                  aria-pressed={!reports() && mode() === key ? "true" : "false"}
                  onClick={() => {
                    setReports(undefined);
                    setQuery((current) => ({
                      ...current,
                      page: 1,
                      starred: key === "starred",
                      reduced: key === "reduced",
                    }));
                  }}
                >
                  <Icon />
                  {name}
                </button>
              )}
            </For>
            <button
              type="button"
              class={reports() ? "active" : ""}
              aria-pressed={reports() ? "true" : "false"}
              onClick={() => {
                if (!reports()) setReports("latest");
              }}
            >
              <FileText />
              找房报告
            </button>
          </nav>
          <div class="tools">
            {report().demo ? (
              <button type="button" class="demo" onClick={() => void demo(false)}>
                示例数据 · 退出
              </button>
            ) : (
              <>
                <button type="button" onClick={() => setDialog("preferences")}>
                  <SlidersHorizontal />
                  找房偏好
                </button>
                {(report().cities.length > 0 || reports()) && (
                  <button type="button" class="primary" onClick={add}>
                    <Plus />
                    采集房源
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </header>
      <main class="shell">
        <Show when={!report().demo && dialog() !== "capture"}>
          <VerificationNotice />
        </Show>
        {error() && (
          <p role="alert">
            {error()}{" "}
            <button type="button" onClick={() => setError("")}>
              关闭
            </button>
          </p>
        )}
        <Show when={reports()} keyed>
          {(current) => (
            <Reports
              session={reportSession}
              id={typeof current === "number" ? current : undefined}
              demo={report().demo}
              refreshCatalog={reload}
            />
          )}
        </Show>
        {reports() ? null : report().cities.length === 0 ? (
          <section class="welcome box">
            <CityArt />
            <div>
              <span class="label">
                <Database />
                本地房源库
              </span>
              <h1>从第一套房源开始</h1>
              <p>在浏览器里筛选房源，保存到本机后比较月租、跟踪降价。</p>
              <div class="entry">
                <button type="button" class="primary" onClick={add}>
                  <CirclePlus />
                  采集房源
                </button>
                {importButton()}
                <button type="button" onClick={() => void demo(true)}>
                  浏览示例
                </button>
                <button type="button" class="icon" aria-label="刷新" onClick={reload}>
                  <RefreshCw />
                </button>
              </div>
            </div>
          </section>
        ) : (
          <>
            <section class="heading">
              <div>
                <h1>{tabs[mode()].name}</h1>
                <span>
                  {report().metrics.cityCount > 1 && `汇总 ${report().metrics.cityCount} 个城市 · `}
                  <Show when={report().metrics.latest} fallback="本地房源库">
                    {(latest) => `最近采集 ${date(latest())}`}
                  </Show>
                </span>
              </div>
              <div class="filters">
                <Select
                  label="城市"
                  icon={<MapPin />}
                  value={query().city}
                  onChange={(city) => filter("city", city || undefined)}
                >
                  <option value="">全部城市</option>
                  <For each={report().cities}>{(id) => <option value={id}>{id}</option>}</For>
                </Select>
                <Select
                  label="平台"
                  icon={<Building2 />}
                  value={query().platform}
                  onChange={(platform) => filter("platform", platform || undefined)}
                >
                  <option value="">全部平台</option>
                  <For each={report().platforms}>
                    {(id) => <option value={id}>{platformName(id)}</option>}
                  </For>
                </Select>
                <label class="budget">
                  <SlidersHorizontal />
                  <input
                    aria-label="月租上限"
                    type="number"
                    min="0.01"
                    step="any"
                    value={query().maxRent ?? ""}
                    placeholder="挂牌上限"
                    title="挂牌月租上限，不含服务费和中介费"
                    onInput={(e) =>
                      filter(
                        "maxRent",
                        e.currentTarget.valueAsNumber > 0
                          ? e.currentTarget.valueAsNumber
                          : undefined,
                      )
                    }
                  />
                  <span>元</span>
                </label>
                <button
                  type="button"
                  class="icon"
                  aria-label="刷新"
                  title="刷新本地数据"
                  onClick={reload}
                >
                  <RefreshCw class={isPending(report) ? "spin" : ""} />
                </button>
              </div>
            </section>
            <Overview report={report()} />
            <section class="box results">
              <div class="list-top">
                <h2>
                  <ChartNoAxesColumn />
                  房源列表 <span>{report().metrics.total}</span>
                </h2>
                <div class="filters">
                  <Show when={!report().demo}>
                    {importButton()}
                    <button
                      type="button"
                      disabled={!report().metrics.total}
                      onClick={() => setDialog("export")}
                    >
                      <Download />
                      导出房源
                    </button>
                  </Show>
                  <label class="search">
                    <Search />
                    <input
                      aria-label="搜索房源"
                      type="search"
                      placeholder="搜索小区、地铁、户型…"
                      value={query().keyword ?? ""}
                      onInput={(e) => filter("keyword", e.currentTarget.value || undefined)}
                    />
                  </label>
                  <Select
                    label="排序"
                    icon={<ArrowDownWideNarrow />}
                    value={query().order ?? "recent"}
                    onChange={(order) => {
                      if (order === "recent" || order === "low" || order === "high")
                        filter("order", order);
                    }}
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
                    <For each={report().items} keyed={(row) => row.url}>
                      {(item) => (
                        <tr>
                          <td>
                            <button
                              type="button"
                              class="listing"
                              aria-label={item().title}
                              onClick={() => setSelected(item())}
                            >
                              <strong>{item().title}</strong>
                              <small>
                                {item().city} · {item().details}
                              </small>
                            </button>
                          </td>
                          <td>
                            <ListingSource item={item()} demo={report().demo} />
                          </td>
                          <td class="price">{money(item().monthlyRent)}</td>
                          <td>
                            <Change item={item()} />
                          </td>
                          <td>{date(item().lastSeen)}</td>
                          <td>
                            <button
                              type="button"
                              class={`icon heart ${item().starred ? "liked" : ""}`}
                              aria-label={item().starred ? "取消收藏" : "收藏"}
                              aria-pressed={item().starred ? "true" : "false"}
                              onClick={() => void star(item())}
                            >
                              <Heart fill={item().starred ? "currentColor" : "none"} />
                            </button>
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
              {report().items.length === 0 ? (
                <div class="blank">
                  没有匹配的房源{" "}
                  <button type="button" onClick={() => setQuery({})}>
                    查看全部
                  </button>
                </div>
              ) : (
                <footer>
                  <span>按详情链接去重</span>
                  <div class="filters">
                    <button
                      type="button"
                      class="icon"
                      disabled={report().page === 1}
                      onClick={() => filter("page", report().page - 1)}
                      aria-label="上一页"
                    >
                      <ChevronLeft />
                    </button>
                    {report().page} / {report().pageCount}
                    <button
                      type="button"
                      class="icon"
                      disabled={report().page === report().pageCount}
                      onClick={() => filter("page", report().page + 1)}
                      aria-label="下一页"
                    >
                      <ChevronRight />
                    </button>
                  </div>
                </footer>
              )}
            </section>
          </>
        )}
      </main>
      <Show when={dialog() === "import"}>
        <ImportListings onClose={dismiss} onImport={() => setQuery({})} />
      </Show>
      <Show when={dialog() === "export"}>
        <ExportListings onClose={dismiss} query={search()} />
      </Show>
      <Show when={dialog() === "preferences"}>
        <PreferenceEditor preferences={report().preferences} onClose={dismiss} refresh={reload} />
      </Show>
      <Show when={dialog() === "capture"}>
        <Capture
          showReport={(id) => {
            dismiss();
            setReports(id);
          }}
          preferences={report().preferences}
          onClose={dismiss}
          refresh={reload}
        />
      </Show>
      <Show when={selected()} keyed>
        {(item) => (
          <Details
            item={item}
            demo={report().demo}
            onClose={() => setSelected(undefined)}
            refresh={reload}
          />
        )}
      </Show>
    </>
  );
}

render(
  () => (
    <Errored
      fallback={(error, reset) => (
        <main class="shell">
          <p role="alert">
            {errorText(error())}{" "}
            <button type="button" onClick={reset}>
              重试
            </button>
          </p>
        </main>
      )}
    >
      <Loading fallback={<main class="shell">正在读取本地房源…</main>}>
        <App />
      </Loading>
    </Errored>
  ),
  document.getElementById("app")!,
);

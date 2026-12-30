import { Copy, Download, FileJson } from "@lucide/solid";
import type { Desktop } from "@rent-sift/client";
import { savedDetail } from "@rent-sift/platforms";
import { checkShareSize, shareFormat } from "@rent-sift/rentals/share";
import { createSignal, For, onSettled, Show } from "solid-js";

import { call, date, errorText, money, platformName, type Query } from "./client.ts";
import { Dialog } from "./Dialogs.tsx";

type Snapshot = Desktop["exportListings"]["result"][number];
type Summary = Desktop["importListings"]["result"];
type Preview = Summary & { text: string };

declare function showSaveFilePicker(options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}): Promise<FileSystemFileHandle>;

function ListingLine(props: { item: Snapshot }) {
  const item = props.item;
  return (
    <div class="share-line">
      <strong>{item.title}</strong>
      <b>{money(item.monthlyRent)}</b>
      <small>
        {item.city} · {platformName(item.platform)} · {date(item.lastSeen)}
        {item.details && ` · ${item.details}`}
      </small>
    </div>
  );
}

async function saveFile(listings: Snapshot[]) {
  const file = new Blob([JSON.stringify({ ...shareFormat, listings }, null, 2)], {
    type: "application/json",
  });
  checkShareSize(file.size);
  const handle = await showSaveFilePicker({
    suggestedName: `rent-sift-${listings.length}套.json`,
    types: [{ description: "Rent Sift 房源", accept: { "application/json": [".json"] } }],
  }).catch((e: unknown) => {
    if (e instanceof DOMException && e.name === "AbortError") return;
    throw e;
  });
  if (!handle) return undefined;
  const stream = await handle.createWritable();
  await stream.write(file);
  await stream.close();
  return handle.name;
}

function shareText(items: Snapshot[]) {
  return items
    .map((item) =>
      [
        `${item.city} · ${item.title} · ${item.monthlyRent === null ? "月租未知" : money(item.monthlyRent) + "/月"}`,
        item.details,
        `${platformName(item.platform)} · ${new Date(item.lastSeen).toLocaleDateString("zh-CN")} 采集`,
        item.url,
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
}

export function ExportListings(props: { query: Query; onClose: () => void }) {
  const [items, setItems] = createSignal<Snapshot[]>([]);
  const [selected, setSelected] = createSignal(new Set<string>());
  const [limit, setLimit] = createSignal(50);
  const [error, setError] = createSignal("");
  const [status, setStatus] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  function select(next: Set<string>) {
    setSelected(next);
    setStatus("");
    setError("");
  }
  async function load() {
    try {
      const rows = await call("exportListings", props.query);
      setItems(rows);
      if (rows.length === 1) select(new Set([rows[0]!.url]));
      if (!rows.length) setError("没有匹配的房源，请调整筛选条件。");
    } catch (e) {
      setError(errorText(e));
    }
  }
  onSettled(() => void load());

  async function share(format: "text" | "json") {
    const picked = items().filter((item) => selected().has(item.url));
    setError("");
    setStatus("");
    setBusy(true);
    try {
      if (picked.some((item) => savedDetail(item.url)?.site.id !== item.platform))
        throw new Error("选中的房源包含无效链接。");
      if (format === "text") {
        await navigator.clipboard.writeText(shareText(picked));
        setStatus(`已复制 ${picked.length} 套房源。`);
      } else {
        const name = await saveFile(picked);
        if (name) setStatus(`已保存 ${picked.length} 套 · ${name}`);
      }
    } catch (e) {
      setError(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? format === "text"
            ? "请允许写入剪贴板。"
            : "请选择可写入的位置。"
          : errorText(e),
      );
    } finally {
      setBusy(false);
    }
  }

  const all = () => selected().size === items().length;
  return (
    <Dialog title="导出房源" onClose={props.onClose}>
      <p>仅分享房源信息、当前报价、采集时间和原始链接。</p>
      <Show when={items().length}>
        <div class="spread">
          <strong>
            已选 {selected().size} / {items().length} 套
          </strong>
          <button
            class="subtle"
            type="button"
            disabled={busy()}
            onClick={() => select(new Set(all() ? [] : items().map((item) => item.url)))}
          >
            {all() ? "取消全选" : "全选"}
          </button>
        </div>
        <div class="share-list">
          <For each={items().slice(0, limit())}>
            {(item) => (
              <label>
                <input
                  type="checkbox"
                  checked={selected().has(item.url)}
                  disabled={busy()}
                  onChange={(event) => {
                    const next = new Set(selected());
                    if (event.currentTarget.checked) next.add(item.url);
                    else next.delete(item.url);
                    select(next);
                  }}
                />
                <ListingLine item={item} />
              </label>
            )}
          </For>
          <Show when={limit() < items().length}>
            <button type="button" class="subtle" onClick={() => setLimit((n) => n + 50)}>
              显示更多房源
            </button>
          </Show>
        </div>
        <div class="actions">
          <button
            type="button"
            disabled={!selected().size || busy()}
            onClick={() => void share("text")}
          >
            <Copy />
            复制文字
          </button>
          <button
            type="button"
            class="primary"
            disabled={!selected().size || busy()}
            onClick={() => void share("json")}
          >
            <Download />
            保存 JSON
          </button>
        </div>
      </Show>
      {status() && <output>{status()}</output>}
      {error() && <p role="alert">{error()}</p>}
    </Dialog>
  );
}

async function readFile(file: File) {
  checkShareSize(file.size);
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("请选择 UTF-8 编码的房源文件。");
  }
}

export function ImportListings(props: { onClose: () => void; onImport: () => void }) {
  const [filename, setFilename] = createSignal("");
  const [preview, setPreview] = createSignal<Preview>();
  const [result, setResult] = createSignal<Summary>();
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  async function submit(source: File | Preview) {
    setError("");
    setBusy(true);
    try {
      if (source instanceof File) {
        setFilename(source.name);
        setPreview(undefined);
        const text = await readFile(source);
        setPreview({ text, ...(await call("importListings", { text, preview: true })) });
      } else {
        setResult(await call("importListings", { text: source.text, preview: false }));
        props.onImport();
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="导入房源" onClose={props.onClose}>
      <Show
        when={!result()}
        fallback={
          <>
            <output>
              已导入 {result()?.added} 套，跳过 {result()?.skipped} 条重复记录。
            </output>
            <div class="actions">
              <span class="muted">保留原采集时间</span>
              <button type="button" class="primary" onClick={props.onClose}>
                查看全部房源
              </button>
            </div>
          </>
        }
      >
        <p>按详情链接去重，保留本机记录。导入不会访问原站。</p>
        <label class="share-file">
          <FileJson />
          选择文件
          <span>{filename() || "Rent Sift JSON"}</span>
          <input
            type="file"
            disabled={busy()}
            aria-label="房源文件"
            accept=".json,application/json"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void submit(file);
            }}
          />
        </label>
        <Show when={preview()} keyed>
          {(info) => (
            <>
              <h4>
                预计新增 {info.added} 套，跳过 {info.skipped} 条重复记录
              </h4>
              <div class="share-list" aria-label="文件预览">
                <For each={info.sample}>{(item) => <ListingLine item={item} />}</For>
              </div>
              <div class="actions">
                <span class="muted">预览前 {info.sample.length} 套</span>
                <button
                  type="button"
                  class="primary"
                  disabled={!info.added || busy()}
                  onClick={() => void submit(info)}
                >
                  确认导入
                </button>
              </div>
            </>
          )}
        </Show>
      </Show>
      {error() && <p role="alert">{error()}</p>}
    </Dialog>
  );
}

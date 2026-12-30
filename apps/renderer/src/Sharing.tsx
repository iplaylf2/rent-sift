import { Copy, Download, FileJson } from "@lucide/solid";
import type { Desktop } from "@rent-sift/client";
import { checkShareSize, shareFormat } from "@rent-sift/rentals/share";
import { createSignal, For, onSettled, Show } from "solid-js";

import { call, date, errorText, money, platformName, type Query } from "./client.ts";
import { Dialog } from "./Dialogs.tsx";

type Snapshot = Desktop["exportListings"]["result"][number];
type Summary = Desktop["importListings"]["result"];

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
  });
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
      if (format === "text") {
        await navigator.clipboard.writeText(shareText(picked));
        setStatus(`已复制 ${picked.length} 套房源，可直接粘贴到聊天窗口。`);
      } else {
        const name = await saveFile(picked);
        setStatus(`已将 ${picked.length} 套房源保存到 ${name}。`);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      if (e instanceof DOMException)
        setError(
          format === "text"
            ? "无法复制，请检查剪贴板权限。"
            : "无法保存文件，请检查写入权限和剩余空间。",
        );
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const all = () => selected().size === items().length;
  return (
    <Dialog title="导出房源" onClose={props.onClose}>
      <p>
        可跨页勾选当前筛选结果。分享内容包括房源描述、报价、采集时间和原始链接，不含收藏标记、历史报价、偏好或报告。
      </p>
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

export function ImportListings(props: { onClose: () => void; onImport: () => void }) {
  const [filename, setFilename] = createSignal("");
  const [preview, setPreview] = createSignal<Summary>();
  const [result, setResult] = createSignal<Summary>();
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let text = "";

  async function read(file: File) {
    setFilename(file.name);
    setPreview(undefined);
    setError("");
    setBusy(true);
    try {
      checkShareSize(file.size);
      const bytes = await file.arrayBuffer();
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error("文件编码无效，请选择 UTF-8 格式的房源文件。");
      }
      setPreview(await call("importListings", { text, preview: true }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      setResult(await call("importListings", { text, preview: false }));
      props.onImport();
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
              <span class="muted">已保留原采集时间</span>
              <button type="button" class="primary" onClick={props.onClose}>
                查看全部房源
              </button>
            </div>
          </>
        }
      >
        <p>选择 Rent Sift 导出的 JSON 文件。导入时跳过重复链接，保留本机记录，不访问原站。</p>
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
              if (file) void read(file);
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
                  onClick={() => void save()}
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

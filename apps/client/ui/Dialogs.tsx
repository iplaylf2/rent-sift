import type { PricePoint, SavedListing } from "@rent-sift/catalog";
import { platforms } from "@rent-sift/rentals";
import { Check, Copy, Trash2, X } from "lucide-preact";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { PageReport } from "../src/page.ts";
import { call, date, errorText, money, platformName } from "./client.ts";
import { Change } from "./Overview.tsx";

function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={onClose} aria-label={title}>
      <div class="spread">
        <h2>{title}</h2>
        <button type="button" class="icon" aria-label="关闭" onClick={onClose}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function guidance(report: PageReport) {
  if (report.state === "needs_human")
    return "请在原窗口检查访问状态，完成登录或验证。回到列表后，点击「保存当前房源」。";
  if (report.state === "rate_limited")
    return `平台已限制访问，请至少等待 ${report.retryAfterSeconds} 秒，然后检查原窗口。`;
  return report.message;
}

export function Capture({ onClose, refresh }: { onClose: () => void; refresh: () => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<string[]>([]);
  async function run(action: "open" | "collect" | "close") {
    setBusy(true);
    try {
      if (action === "open") {
        const result = await call<PageReport>({ action, url: url.trim() });
        setMessages([guidance(result)]);
      } else if (action === "collect") {
        const { pages, saved } = await call<{ pages: PageReport[]; saved: number }>({ action });
        setMessages([
          `本次保存或更新 ${saved} 套房源`,
          ...pages
            .filter((p) => p.state !== "ready")
            .map((p) => `${platformName(p.platform)} · ${guidance(p)}`),
        ]);
        refresh();
      } else {
        await call({ action });
        setMessages(["采集窗口已关闭。"]);
      }
    } catch (e) {
      setMessages([errorText(e)]);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="采集房源" onClose={onClose}>
      <p>粘贴目标城市的租房列表网址，或选择示例地址。</p>
      <div class="examples">
        {platforms.map((p) => (
          <button type="button" key={p.id} onClick={() => setUrl(p.example)}>
            <i class={`dot ${p.id}`} />
            {platformName(p.id)} · {p.city(new URL(p.example))}
          </button>
        ))}
      </div>
      <form
        class="entry"
        onSubmit={(e) => {
          e.preventDefault();
          void run("open");
        }}
      >
        <input
          type="url"
          aria-label="列表网址"
          value={url}
          onInput={(e) => setUrl(e.currentTarget.value)}
          required
          placeholder="https://…"
        />
        <button class="primary" disabled={busy || !url.trim()} type="submit">
          打开列表
        </button>
      </form>
      <p>
        在采集窗口中完成验证、调整筛选条件，回到这里保存已打开的列表。登录和验证码只在原网站填写。
      </p>
      {messages.length > 0 && (
        <div class="notice" role="status">
          {messages.map((m, i) => (
            <div key={i}>{m}</div>
          ))}
        </div>
      )}
      <div class="actions">
        <button type="button" disabled={busy} onClick={() => run("close")}>
          结束浏览
        </button>
        <button type="button" class="primary" disabled={busy} onClick={() => run("collect")}>
          {busy ? "处理中…" : "保存当前房源"}
        </button>
      </div>
    </Dialog>
  );
}

export function Details({
  item,
  demo,
  onClose,
  refresh,
}: {
  item: SavedListing;
  demo: boolean;
  onClose: () => void;
  refresh: () => void;
}) {
  const [history, setHistory] = useState<PricePoint[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const url = item.url;
  useEffect(() => {
    call<PricePoint[]>({ action: "history", url })
      .then(setHistory)
      .catch((e) => setError(errorText(e)));
  }, [url]);
  async function remove() {
    if (!confirm) return setConfirm(true);
    try {
      await call({ action: "remove", url });
      refresh();
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <Dialog title="房源详情" onClose={onClose}>
      <h3>{item.title}</h3>
      <p>
        {item.city} · {platformName(item.platform)} · {item.details}
      </p>
      <div class="big">
        {money(item.monthlyRent)}
        <small> / 月</small> <Change item={item} />
      </div>
      <p>
        首次采集 {new Date(item.firstSeen).toLocaleDateString("zh-CN")} · 最近采集{" "}
        {date(item.lastSeen)}
      </p>
      <h4>租金记录</h4>
      <div class="history">
        {history.map((point) => (
          <div class="spread" key={point.seen}>
            <span>{new Date(point.seen).toLocaleString("zh-CN")}</span>
            <b>{money(point.rent)}</b>
          </div>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div class="actions">
        <button type="button" class="danger" onClick={remove}>
          <Trash2 />
          {confirm ? "确认删除房源和租金记录" : "移出房源库"}
        </button>
        {!demo && (
          <button
            type="button"
            class="primary"
            onClick={() =>
              navigator.clipboard
                .writeText(url)
                .then(() => setCopied(true))
                .catch(() => setError(url))
            }
          >
            {copied ? <Check /> : <Copy />}
            {copied ? "已复制" : "复制原始链接"}
          </button>
        )}
      </div>
    </Dialog>
  );
}

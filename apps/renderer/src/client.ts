import type { Desktop } from "@rent-sift/desktop";
import { platforms } from "@rent-sift/platforms";
import type { Filters } from "@rent-sift/rentals";
import { configure } from "arktype/config";

// The desktop CSP prohibits code generation. Configure ArkType before loading the schemas.
configure({ jitless: true });

export type Query = Desktop["search"]["params"];
export type Report = Desktop["search"]["result"];
export type SavedListing = Report["items"][number];

export const platformName = (id: string) => platforms.find((site) => site.id === id)?.name ?? id;
export const money = (n: number | null | undefined) =>
  n == null ? "未知" : `¥${n.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
export const date = (n: number) =>
  new Date(n).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
export const errorText = (e: unknown) => (e instanceof Error ? e.message : "操作失败");
export const buttonLabel = (title: string) => ({ title, "aria-label": title });

export function handleAction<Args extends unknown[]>(
  showError: (message: string) => void,
  run: (...args: Args) => Promise<void>,
) {
  return (...args: Args) => {
    run(...args).catch((error: unknown) => showError(errorText(error)));
  };
}

export async function call<K extends keyof Desktop>(
  action: K,
  params: Desktop[K]["params"],
): Promise<Desktop[K]["result"]> {
  const response = await fetch("/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, params }),
  });
  const data: unknown = await response.json().catch(() => {
    throw new Error("无法读取桌面端响应。");
  });
  if (!response.ok) {
    if (data && typeof data === "object" && "message" in data && typeof data.message === "string")
      throw new Error(data.message);
    throw new Error("桌面端请求失败。");
  }
  const { commands } = await import("@rent-sift/desktop");
  try {
    return commands[action].result.assert(data);
  } catch (cause) {
    throw new Error("桌面端返回的数据格式有误。", { cause });
  }
}

export function criteria({ city, minRent, maxRent, keyword, rentalType, bedrooms }: Filters) {
  return [
    city,
    rentalType,
    bedrooms && `${bedrooms} 居室`,
    minRent !== undefined && `月租 ≥ ${money(minRent)}`,
    maxRent !== undefined && `月租 ≤ ${money(maxRent)}`,
    keyword && `包含「${keyword}」`,
  ]
    .filter(Boolean)
    .join(" · ");
}

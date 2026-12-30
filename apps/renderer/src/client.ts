import type { Desktop } from "@rent-sift/client";
import { platforms } from "@rent-sift/platforms";
import type { Filters } from "@rent-sift/rentals";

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

export async function call<K extends keyof Desktop>(
  action: K,
  params: Desktop[K]["params"],
): Promise<Desktop[K]["result"]> {
  const response = await fetch("/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, params }),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.message);
  return data;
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

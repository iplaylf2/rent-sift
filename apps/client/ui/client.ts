import { platforms } from "@rent-sift/rentals";

import type { Command } from "../src/desktop.ts";

export const platformName = (id: string) => platforms.find((site) => site.id === id)?.name ?? id;
export const money = (n: number | null) =>
  n === null ? "未知" : `¥${n.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
export const date = (n: number) =>
  new Date(n).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
export const errorText = (e: unknown) => (e instanceof Error ? e.message : "操作失败");

export async function call<T>(input: Command): Promise<T> {
  const response = await fetch("/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.message);
  return data;
}

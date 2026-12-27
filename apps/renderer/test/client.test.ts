import { afterEach, expect, test, vi } from "vitest";

import { call } from "../src/client.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the desktop receives only the chosen action and its parameters", async () => {
  const url = "https://hz.5i5j.com/zufang/";
  const history = [
    { seen: 100, rent: 3200 },
    { seen: 120, rent: null },
  ];
  const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(history));
  vi.stubGlobal("fetch", send);
  expect(await call("history", { url })).toEqual(history);
  expect(send).toHaveBeenCalledWith("/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "history", params: { url } }),
  });
});

test("a rejected command surfaces the host message without retrying", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ message: "请先退出示例" }, { status: 400 }));
  vi.stubGlobal("fetch", send);
  await expect(call("collect", {})).rejects.toThrow("请先退出示例");
  expect(send).toHaveBeenCalledTimes(1);
});

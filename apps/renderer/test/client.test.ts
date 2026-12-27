import { afterEach, expect, test, vi } from "vitest";

import { call } from "../src/client.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a rejected command surfaces the host message without retrying", async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ message: "请先退出示例" }, { status: 400 }));
  vi.stubGlobal("fetch", send);
  await expect(call("collect", {})).rejects.toThrow("请先退出示例");
  expect(send).toHaveBeenCalledTimes(1);
});

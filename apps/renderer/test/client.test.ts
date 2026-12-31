import { expect, test, vi } from "vitest";

import { call, handleAction } from "../src/client.ts";

test("desktop responses are checked against the requested command", async () => {
  using fetch = vi.spyOn(globalThis, "fetch");
  const status = { mode: "idle", pauses: [], tabs: [] };
  fetch.mockResolvedValueOnce(Response.json(status));
  await expect(call("browserStatus", {})).resolves.toEqual(status);
  fetch.mockResolvedValueOnce(Response.json(status));
  await expect(call("verification", {})).rejects.toThrow("数据格式有误");
  fetch.mockResolvedValueOnce(Response.json({ ...status, tabs: [{ id: 1 }] }));
  await expect(call("browserStatus", {})).rejects.toThrow("数据格式有误");
});

test("failed actions report a safe message once without retrying the command", async () => {
  using fetch = vi.spyOn(globalThis, "fetch");
  fetch.mockResolvedValueOnce(Response.json({ message: "请先打开列表" }, { status: 400 }));
  const { promise, resolve } = Promise.withResolvers<string>();
  const collect = handleAction(resolve, async () => {
    await call("collect", {});
  });
  collect();
  await expect(promise).resolves.toBe("请先打开列表");
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockResolvedValueOnce(Response.json({ message: {} }, { status: 400 }));
  await expect(call("collect", {})).rejects.toThrow("桌面端请求失败");
  fetch.mockResolvedValueOnce(new Response("invalid JSON"));
  await expect(call("collect", {})).rejects.toThrow("无法读取桌面端响应");
});

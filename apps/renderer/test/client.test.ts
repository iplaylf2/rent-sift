import { expect, test, vi } from "vitest";

import { call } from "../src/client.ts";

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

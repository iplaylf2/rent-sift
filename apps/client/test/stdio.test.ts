import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import test from "node:test";
import { platforms } from "@rent-sift/rentals";

test("MCP exposes the registry and validates requests before launching Chromium", {
  timeout: 10000,
}, async (t) => {
  const child = spawn(process.execPath, ["src/main.ts"], { stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();

  let id = 0;
  async function request(method: string, params: object) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params })}\n`);
    const line = await lines.next();
    assert.ok(!line.done);
    const response = JSON.parse(line.value);
    assert.equal(response.id, id);
    assert.equal(response.error, undefined);
    return response.result;
  }

  const init = await request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "rent-sift-test", version: "1.0.0" },
  });
  assert.equal(init.serverInfo.name, "rent-sift");
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const call = (name: string, args = {}) => request("tools/call", { name, arguments: args });
  const sites = await call("list_platforms");
  assert.deepEqual(
    sites.structuredContent.platforms,
    platforms.map(({ id, name, example }) => ({ id, name, example })),
  );
  assert.equal((await call("open_rentals", { url: "https://example.org/zufang/" })).isError, true);
  assert.equal((await call("collect_rentals", { maxRent: -1 })).isError, true);
  assert.equal((await call("collect_rentals")).isError, true);
  assert.equal((await call("close_browser")).structuredContent.closed, true);
  child.stdin.end();
});

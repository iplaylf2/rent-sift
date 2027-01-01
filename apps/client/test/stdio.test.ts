import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import { AjvJsonSchemaValidator } from "@modelcontextprotocol/server/validators/ajv";
import { Catalog } from "@rent-sift/catalog";
import { type } from "arktype";
import { test, type TestContext } from "vitest";

const reply = type({ jsonrpc: "'2.0'", id: "number", result: "unknown", "error?": "never" });
const registry = type({
  tools: type({
    name: "string",
    inputSchema: "object",
    outputSchema: { type: "'object'", additionalProperties: "false", required: "string[] > 0" },
  }).array(),
});
const success = type({
  "isError?": "false",
  structuredContent: "object",
  content: [{ type: "'text'", text: "string" }],
});
const failure = type({ isError: "true", content: [{ type: "'text'", text: "string" }] });
const publication = type({ count: "number", reportId: "number" });

async function connect(t: TestContext, protocolVersion: string) {
  const dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-mcp-"));
  const path = join(dir.path, "rentals.sqlite3");
  const child = spawn(process.execPath, ["src/main.ts"], {
    cwd: new URL("../", import.meta.url),
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, RENT_SIFT_DATA_DIR: dir.path },
  });
  const closed = once(child, "close");
  t.onTestFinished(async () => {
    try {
      child.stdin.end();
      await closed;
      assert.equal(child.exitCode, 0);
    } finally {
      dir.remove();
    }
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();

  const clientInfo = { name: "rent-sift-test", version: "1.0.0" };
  const legacy = protocolVersion === "2025-11-25";
  const envelope = legacy
    ? {}
    : {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": protocolVersion,
          "io.modelcontextprotocol/clientInfo": clientInfo,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      };
  let requestId = 0;
  async function request(method: string, params: object) {
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: ++requestId, method, params: { ...envelope, ...params } })}\n`,
    );
    const line = await lines.next();
    assert.ok(!line.done);
    const response = reply.assert(JSON.parse(line.value));
    assert.equal(response.id, requestId);
    return response.result;
  }

  const info = legacy
    ? await request("initialize", { protocolVersion, capabilities: {}, clientInfo })
    : await request("server/discover", {});
  if (legacy) child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  else assert.partialDeepStrictEqual(info, { supportedVersions: [protocolVersion] });

  const call = (name: string, args = {}) => request("tools/call", { name, arguments: args });
  return { request, call, path };
}

test("MCP 2025 initializes and returns text alongside structured data", async (t) => {
  const { call } = await connect(t, "2025-11-25");
  const { content, structuredContent } = success.assert(await call("browser_status"));
  assert.deepEqual(JSON.parse(content[0].text), structuredContent);
});

test(
  "MCP 2026 exposes tool schemas and operates on the shared catalog",
  { timeout: 10000 },
  async (t) => {
    const { request, call, path } = await connect(t, "2026-07-28");
    const { tools } = registry.assert(await request("tools/list", {}));
    const validator = new AjvJsonSchemaValidator();
    function tool(name: string) {
      const entry = tools.find((candidate) => candidate.name === name);
      assert.ok(entry, name);
      return entry;
    }
    assert.partialDeepStrictEqual(tool("collect_rentals").inputSchema, {
      additionalProperties: false,
      properties: {
        save: { default: true },
        includeListings: { default: false },
        usePreferences: { default: true },
      },
    });
    assert.partialDeepStrictEqual(tool("open_rentals").inputSchema, {
      properties: { login: { default: false } },
    });

    async function output(name: string, args = {}) {
      const { structuredContent } = success.assert(await call(name, args));
      const check = validator.getValidator(tool(name).outputSchema);
      assert.ok(check(structuredContent).valid, name);
      return structuredContent;
    }
    async function rejected(name: string, args = {}) {
      return failure.assert(await call(name, args)).content[0].text;
    }
    const analyze = (args = {}) => output("analyze_rentals", args);
    assert.partialDeepStrictEqual(await output("browser_status"), { mode: "idle" });
    assert.partialDeepStrictEqual(await output("list_platforms"), { city: null });
    await rejected("open_rentals", { url: "https://example.org/zufang/" });
    assert.match(await rejected("collect_rentals", { maxRent: -1 }), /maxRent/);
    await rejected("analyze_rentals", { extra: true });
    assert.match(await rejected("collect_rentals"), /请先打开/);
    assert.partialDeepStrictEqual(await analyze(), { metrics: { total: 0 } });
    assert.partialDeepStrictEqual(await output("get_preferences"), { preferences: null });
    assert.deepEqual(await output("close_browser"), { closed: true });
    assert.equal(existsSync(path), false);
    using db = new Catalog(path);
    db.pause("lianjia", Date.now() - 1);
    assert.partialDeepStrictEqual(await output("browser_status"), {
      pauses: [{ platform: "lianjia", retryAfterSeconds: 0 }],
    });
    await rejected("confirm_resume", { platform: "unknown" });
    assert.partialDeepStrictEqual(await output("confirm_resume", { platform: "lianjia" }), {
      resumed: true,
    });
    assert.deepEqual(await output("browser_status"), {
      mode: "idle",
      tabs: [],
      pauses: [],
    });
    db.save([
      {
        url: "https://hz.5i5j.com/zufang/101.html",
        platform: "5i5j",
        city: "杭州",
        title: "仅限本地查看",
        details: "某小区",
        monthlyRent: 3100,
        rentalType: null,
        bedrooms: null,
      },
    ]);
    using writer = new DatabaseSync(path);
    writer.exec("BEGIN IMMEDIATE; UPDATE listing SET monthlyRent = 2800");
    const summary = await output("analyze_rentals", { city: "杭州" });
    assert.partialDeepStrictEqual(summary, { metrics: { median: 3100 } });
    assert.doesNotMatch(JSON.stringify(summary), /仅限本地查看|101\.html/);
    writer.exec("COMMIT");
    assert.partialDeepStrictEqual(await analyze(), { metrics: { median: 2800 } });
    assert.partialDeepStrictEqual(await analyze({ city: "北京" }), {
      metrics: { total: 0 },
      cities: [],
    });
    const preferences = {
      filters: { city: "杭州", maxRent: 2700 },
      publicTransit: [{ destination: "中央公园站", maxTransfers: 0 }],
      notes: "希望小区安静",
    };
    await rejected("set_preferences", { preferences });
    assert.deepEqual(
      await output("set_preferences", {
        preferences: { ...preferences, notes: "  希望小区安静  " },
        expected: null,
      }),
      { preferences },
    );
    const local = await analyze();
    assert.partialDeepStrictEqual(local, { filters: preferences.filters, metrics: { total: 0 } });
    assert.doesNotMatch(JSON.stringify(local), /中央公园站|希望小区安静/);
    assert.partialDeepStrictEqual(await output("list_platforms"), {
      city: "杭州",
      platforms: [{ id: "lianjia", url: "https://hz.lianjia.com/zufang/" }],
    });
    for (const args of [{ maxRent: 2900 }, { usePreferences: false }])
      assert.partialDeepStrictEqual(await analyze(args), { metrics: { total: 1 } });
    assert.match(await rejected("collect_rentals", { minRent: 3000 }), /月租下限/);
    await rejected("set_preferences", {
      preferences: { filters: { platform: "5i5j" } },
      expected: preferences,
    });
    assert.deepEqual(await output("get_preferences"), { preferences });
    const editedPreferences = { ...preferences, notes: "桌面端的新备注" };
    db.setPreferences(editedPreferences, preferences);
    const stale = await rejected("set_preferences", { preferences: null, expected: preferences });
    assert.match(stale, /其他窗口已修改/);
    assert.deepEqual(db.getPreferences(), editedPreferences);
    await output("set_preferences", { preferences: null, expected: editedPreferences });
    assert.equal(db.getPreferences(), null);
    const {
      items: [item],
    } = type({ items: [{ url: "string" }] }).assert(
      await output("search_rentals", { order: "low" }),
    );
    const entry = { url: item.url, reason: "预算内", terms: { station: "起点", meters: 0 } };
    const report = {
      title: "西湖找房",
      summary: "一套可选",
      caveat: "仅列表",
      candidates: [entry],
    };
    const input = validator.getValidator(tool("publish_report").inputSchema);
    assert.ok(input(report).valid);
    assert.equal(input({ ...report, candidates: [{ url: item.url }] }).valid, false);
    const sent = publication.assert(await output("publish_report", report));
    assert.equal(sent.count, 1);
    const saved = db.reports(sent.reportId).report?.items[0];
    assert.equal(saved?.reason, entry.reason);
    assert.deepEqual(saved?.terms, entry.terms);
    await rejected("publish_report", { ...report, candidates: [{ ...entry, caution: " " }] });
    assert.partialDeepStrictEqual(await output("search_rentals", { reportId: sent.reportId }), {
      total: 1,
    });
    assert.partialDeepStrictEqual(await output("search_rentals", { reportId: sent.reportId + 1 }), {
      total: 0,
    });
    await rejected("search_rentals", { page: 0 });
    for (const [terms, issue] of [
      [{ meters: 0 }, /station.*上车站/],
      [{ station: "起点", transfers: 0 }, /destination.*目的地/],
      [{ destination: "终点", rideMinutes: 17 }, /上车站/],
      [{ station: "起点", route: "直达" }, /目的地/],
    ] as const) {
      const error = await rejected("publish_report", {
        ...report,
        candidates: [{ ...entry, terms }],
      });
      assert.match(error, issue);
    }
    assert.equal(db.reports().report?.id, sent.reportId);
  },
);

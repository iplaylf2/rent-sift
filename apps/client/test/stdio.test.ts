import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import { Catalog } from "@rent-sift/catalog";
import { type } from "arktype";
import { test } from "vitest";

const reply = type({ jsonrpc: "'2.0'", id: "number", result: "unknown", "error?": "never" });
const registry = type({ tools: type({ name: "string", inputSchema: "object" }).array() });
const success = type({ "isError?": "false", structuredContent: "object" });
const failure = type({ isError: "true", content: [{ type: "'text'", text: "string" }] });
const analysis = type({
  metrics: { total: "number", median: "number | null" },
  filters: "object",
  cities: "string[]",
});
const publication = type({ count: "number", reportId: "number" });

test(
  "MCP exposes the registry and validates requests before launching Chromium",
  {
    timeout: 10000,
  },
  async (t) => {
    const dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-mcp-"));
    const path = join(dir.path, "rentals.sqlite3");
    const child = spawn(process.execPath, ["src/main.ts"], {
      cwd: new URL("../", import.meta.url),
      stdio: ["pipe", "pipe", "inherit"],
      env: { ...process.env, RENT_SIFT_DATA_DIR: dir.path },
    });
    const closed = once(child, "close");
    t.onTestFinished(async () => {
      // Windows keeps the SQLite files locked until the MCP process exits.
      try {
        if (child.exitCode === null) child.kill();
        await closed;
      } finally {
        dir.remove();
      }
    });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();

    let requestId = 0;
    async function request(method: string, params: object) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: ++requestId, method, params })}\n`);
      const line = await lines.next();
      assert.ok(!line.done);
      const response = reply.assert(JSON.parse(line.value));
      assert.equal(response.id, requestId);
      return response.result;
    }

    await request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "rent-sift-test", version: "1.0.0" },
    });
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const { tools } = registry.assert(await request("tools/list", {}));
    function schema(name: string) {
      const tool = tools.find((entry) => entry.name === name);
      assert.ok(tool, name);
      return tool.inputSchema;
    }
    assert.partialDeepStrictEqual(schema("collect_rentals"), {
      additionalProperties: false,
      properties: {
        save: { default: true },
        includeListings: { default: false },
        usePreferences: { default: true },
      },
    });
    assert.partialDeepStrictEqual(schema("open_rentals"), {
      properties: { login: { default: false } },
    });

    const call = (name: string, args = {}) => request("tools/call", { name, arguments: args });
    async function output(name: string, args = {}) {
      return success.assert(await call(name, args)).structuredContent;
    }
    async function rejected(name: string, args = {}) {
      return failure.assert(await call(name, args)).content[0].text;
    }
    const analyze = async (args = {}) => analysis.assert(await output("analyze_rentals", args));
    assert.partialDeepStrictEqual(await output("browser_status"), { mode: "idle" });
    const sites = type({ city: "null", platforms: type({ "example?": "string" }).array() }).assert(
      await output("list_platforms"),
    );
    assert.ok(sites.platforms.some((site) => site.example));
    await rejected("open_rentals", { url: "https://example.org/zufang/" });
    assert.match(await rejected("collect_rentals", { maxRent: -1 }), /maxRent/);
    for (const query of [{ minRent: 5000, maxRent: 4000 }, { bedrooms: 1.5 }, { extra: true }]) {
      await rejected("analyze_rentals", query);
    }
    assert.match(await rejected("collect_rentals"), /请先打开/);
    assert.equal((await analyze()).metrics.total, 0);
    assert.partialDeepStrictEqual(await output("get_preferences"), { preferences: null });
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
    const summary = await call("analyze_rentals", { city: "杭州" });
    assert.partialDeepStrictEqual(summary, { structuredContent: { metrics: { median: 3100 } } });
    assert.ok(!JSON.stringify(summary).includes("仅限本地查看"));
    assert.ok(!JSON.stringify(summary).includes("/zufang/101.html"));
    writer.exec("COMMIT");
    assert.equal((await analyze()).metrics.median, 2800);
    const other = await analyze({ city: "北京" });
    assert.equal(other.metrics.total, 0);
    assert.deepEqual(other.cities, []);
    const preferences = {
      filters: { city: "杭州", maxRent: 2700 },
      publicTransit: [{ destination: "中央公园站", maxTransfers: 0 }],
      notes: "希望小区安静",
    };
    await rejected("set_preferences", { preferences });
    await output("set_preferences", { preferences, expected: null });
    const local = await analyze();
    assert.deepEqual(local.filters, preferences.filters);
    assert.equal(local.metrics.total, 0);
    assert.ok(!JSON.stringify(local).includes("中央公园站"));
    assert.partialDeepStrictEqual(await output("list_platforms"), {
      city: "杭州",
      platforms: [{ id: "lianjia", url: "https://hz.lianjia.com/zufang/" }],
    });
    assert.equal((await analyze({ maxRent: 2900 })).metrics.total, 1);
    assert.equal((await analyze({ usePreferences: false })).metrics.total, 1);
    assert.match(await rejected("collect_rentals", { minRent: 3000 }), /月租下限/);
    for (const filters of [{ city: " " }, { platform: "5i5j" }]) {
      await rejected("set_preferences", { preferences: { filters }, expected: preferences });
    }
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
    const {
      properties: {
        candidates: { items: candidate },
      },
    } = type({
      properties: { candidates: { items: { required: "string[]" } } },
    }).assert(schema("publish_report"));
    assert.deepEqual(candidate.required.toSorted(), ["reason", "url"]);
    const entry = { url: item.url, reason: "预算内" };
    const report = {
      title: "西湖找房",
      summary: "一套可选",
      caveat: "仅列表",
      candidates: [entry],
    };
    const sent = publication.assert(await output("publish_report", report));
    assert.equal(sent.count, 1);
    const saved = db.reports(sent.reportId).report?.items[0];
    assert.equal(saved?.reason, entry.reason);
    assert.equal(saved?.caution, null);
    await rejected("publish_report", { ...report, candidates: [{ ...entry, caution: " " }] });
    assert.partialDeepStrictEqual(await output("search_rentals", { reportId: sent.reportId }), {
      total: 1,
    });
    assert.partialDeepStrictEqual(await output("search_rentals", { reportId: sent.reportId + 1 }), {
      total: 0,
    });
    await rejected("search_rentals", { page: 0 });
    const segment = { station: "起点站", destination: "终点站", rideMinutes: 17 };
    for (const terms of [
      { station: "起点站", rideMinutes: 17 },
      { destination: "终点站", transfers: 0 },
      { station: "起点站", route: "直达" },
      { meters: 250 },
    ]) {
      const result = await rejected("publish_report", {
        ...report,
        candidates: [{ ...entry, terms }],
      });
      assert.match(result, /上车站/);
    }
    assert.equal(db.reports().report?.id, sent.reportId);
    const revision = publication.assert(
      await output("publish_report", {
        ...report,
        target: sent.reportId,
        candidates: [{ ...entry, terms: segment }],
      }),
    );
    const updated = db.reports(revision.reportId).report;
    assert.deepEqual(updated?.items[0]?.terms, segment);
    assert.equal(updated?.series, sent.reportId);
    await output("publish_report", { ...report, target: "new" });
    assert.equal(db.reports().history.length, 2);
    child.stdin.end();
    await closed;
    assert.equal(child.exitCode, 0);
  },
);

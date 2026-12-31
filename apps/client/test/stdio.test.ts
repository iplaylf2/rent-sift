import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import { Catalog } from "@rent-sift/catalog";
import { test } from "vitest";

test(
  "MCP exposes the registry and validates requests before launching Chromium",
  {
    timeout: 10000,
  },
  async (t) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), "rent-sift-mcp-"));
    const path = join(dir.path, "rentals.sqlite3");
    const child = spawn(process.execPath, ["src/main.ts"], {
      cwd: new URL("../", import.meta.url),
      stdio: ["pipe", "pipe", "inherit"],
      env: { ...process.env, RENT_SIFT_DATA_DIR: dir.path },
    });
    t.onTestFinished(() => {
      child.kill();
    });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();

    let requestId = 0;
    async function request(method: string, params: object) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: ++requestId, method, params })}\n`);
      const line = await lines.next();
      assert.ok(!line.done);
      const response = JSON.parse(line.value);
      assert.equal(response.id, requestId);
      assert.equal(response.error, undefined);
      return response.result;
    }

    await request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "rent-sift-test", version: "1.0.0" },
    });
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const { tools } = await request("tools/list", {});
    function schema(name: string) {
      return tools.find((tool: { name: string }) => tool.name === name).inputSchema;
    }
    const collect = schema("collect_rentals");
    assert.equal(collect.additionalProperties, false);
    assert.equal(collect.properties.save.default, true);
    assert.equal(collect.properties.includeListings.default, false);
    assert.equal(collect.properties.usePreferences.default, true);
    const open = schema("open_rentals");
    assert.equal(open.properties.login.default, false);
    const call = (name: string, args = {}) => request("tools/call", { name, arguments: args });
    assert.equal((await call("browser_status")).structuredContent.mode, "idle");
    const sites = (await call("list_platforms")).structuredContent;
    assert.equal(sites.city, null);
    assert.ok(sites.platforms.some((site: { example?: string }) => site.example));
    assert.equal(
      (await call("open_rentals", { url: "https://example.org/zufang/" })).isError,
      true,
    );
    const invalid = await call("collect_rentals", { maxRent: -1 });
    assert.match(invalid.content[0].text, /maxRent/);
    for (const query of [{ minRent: 5000, maxRent: 4000 }, { bedrooms: 1.5 }, { extra: true }]) {
      assert.equal((await call("analyze_rentals", query)).isError, true);
    }
    const unopened = await call("collect_rentals");
    assert.match(unopened.content[0].text, /请先打开/);
    assert.equal((await call("analyze_rentals")).structuredContent.metrics.total, 0);
    assert.equal((await call("get_preferences")).structuredContent.preferences, null);
    assert.equal(existsSync(path), false);
    using db = new Catalog(path);
    db.pause("lianjia", Date.now() - 1);
    const paused = (await call("browser_status")).structuredContent;
    assert.equal(paused.pauses[0].platform, "lianjia");
    assert.equal(paused.pauses[0].retryAfterSeconds, 0);
    assert.equal((await call("confirm_resume", { platform: "unknown" })).isError, true);
    assert.equal(
      (await call("confirm_resume", { platform: "lianjia" })).structuredContent.resumed,
      true,
    );
    assert.deepEqual((await call("browser_status")).structuredContent, {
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
    assert.equal(summary.structuredContent.metrics.median, 3100);
    assert.ok(!JSON.stringify(summary).includes("仅限本地查看"));
    assert.ok(!JSON.stringify(summary).includes("/zufang/101.html"));
    writer.exec("COMMIT");
    assert.equal((await call("analyze_rentals")).structuredContent.metrics.median, 2800);
    const other = await call("analyze_rentals", { city: "北京" });
    assert.equal(other.structuredContent.metrics.total, 0);
    assert.deepEqual(other.structuredContent.cities, []);
    const preferences = {
      filters: { city: "杭州", maxRent: 2700 },
      publicTransit: [{ destination: "中央公园站", maxTransfers: 0 }],
      notes: "希望小区安静",
    };
    assert.equal((await call("set_preferences", { preferences })).isError, true);
    await call("set_preferences", { preferences, expected: null });
    const local = (await call("analyze_rentals")).structuredContent;
    assert.deepEqual(local.filters, preferences.filters);
    assert.equal(local.metrics.total, 0);
    assert.ok(!JSON.stringify(local).includes("中央公园站"));
    const urls = (await call("list_platforms")).structuredContent;
    assert.equal(urls.city, "杭州");
    assert.equal(
      urls.platforms.find((site: { id: string }) => site.id === "lianjia").url,
      "https://hz.lianjia.com/zufang/",
    );
    assert.equal(
      (await call("analyze_rentals", { maxRent: 2900 })).structuredContent.metrics.total,
      1,
    );
    assert.equal(
      (await call("analyze_rentals", { usePreferences: false })).structuredContent.metrics.total,
      1,
    );
    const conflict = await call("collect_rentals", { minRent: 3000 });
    assert.match(conflict.content[0].text, /月租下限/);
    for (const filters of [{ city: " " }, { platform: "5i5j" }]) {
      assert.equal(
        (await call("set_preferences", { preferences: { filters }, expected: preferences }))
          .isError,
        true,
      );
    }
    assert.deepEqual((await call("get_preferences")).structuredContent.preferences, preferences);
    const editedPreferences = { ...preferences, notes: "桌面端的新备注" };
    db.setPreferences(editedPreferences, preferences);
    const stale = await call("set_preferences", { preferences: null, expected: preferences });
    assert.equal(stale.isError, true);
    assert.match(stale.content[0].text, /其他窗口已修改/);
    assert.deepEqual(db.getPreferences(), editedPreferences);
    await call("set_preferences", { preferences: null, expected: editedPreferences });
    assert.equal(db.getPreferences(), null);
    const localPage = (await call("search_rentals", { order: "low" })).structuredContent;
    assert.equal(localPage.items.length, 1);
    const candidate = schema("publish_report").properties.candidates.items;
    assert.deepEqual(candidate.required.toSorted(), ["reason", "url"]);
    const entry = { url: localPage.items[0].url, reason: "预算内" };
    const report = {
      title: "西湖找房",
      summary: "一套可选",
      caveat: "仅列表",
      candidates: [entry],
    };
    const sent = (await call("publish_report", report)).structuredContent;
    assert.equal(sent.count, 1);
    const saved = db.reports(sent.reportId).report?.items[0];
    assert.equal(saved?.reason, entry.reason);
    assert.equal(saved?.caution, null);
    assert.equal(
      (await call("publish_report", { ...report, candidates: [{ ...entry, caution: " " }] }))
        .isError,
      true,
    );
    assert.equal(
      (await call("search_rentals", { reportId: sent.reportId })).structuredContent.total,
      1,
    );
    assert.equal(
      (await call("search_rentals", { reportId: sent.reportId + 1 })).structuredContent.total,
      0,
    );
    assert.equal((await call("search_rentals", { page: 0 })).isError, true);
    const segment = { station: "起点站", destination: "终点站", rideMinutes: 17 };
    for (const terms of [
      { station: "起点站", rideMinutes: 17 },
      { destination: "终点站", transfers: 0 },
      { station: "起点站", route: "直达" },
      { meters: 250 },
    ]) {
      const result = await call("publish_report", { ...report, candidates: [{ ...entry, terms }] });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /上车站/);
    }
    assert.equal(db.reports().report?.id, sent.reportId);
    const revision = await call("publish_report", {
      ...report,
      target: sent.reportId,
      candidates: [{ ...entry, terms: segment }],
    });
    const updated = db.reports(revision.structuredContent.reportId).report;
    assert.deepEqual(updated?.items[0]?.terms, segment);
    assert.equal(updated?.series, sent.reportId);
    await call("publish_report", { ...report, target: "new" });
    assert.equal(db.reports().history.length, 2);
    child.stdin.end();
  },
);

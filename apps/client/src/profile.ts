import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { dataDirectory } from "@rent-sift/catalog";
import { platforms } from "@rent-sift/platforms";
import { chromium } from "patchright";

import { browserChannel } from "./browser-channel.ts";

export function browserProfile(directory = dataDirectory(), headless = false) {
  const root = join(directory, "rent-sift-chromium");
  const profile = join(root, "profile");
  const lockFile = join(root, "lock.sqlite3");
  const signals = platforms.map(({ id }) => ({ id, path: join(root, `verify-${id}`) }));
  function clearSignals() {
    for (const { path } of signals) {
      try {
        rmSync(path, { force: true });
      } catch {
        console.error("无法清除旧的验证提示。");
      }
    }
  }

  // Serialize launches and deletion across processes without locking the rental catalog.
  function tryLock() {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(lockFile);
    try {
      db.exec("BEGIN IMMEDIATE");
      return db;
    } catch (error) {
      db.close();
      if (error instanceof Error && "errcode" in error && error.errcode === 5) return undefined;
      throw error;
    }
  }

  function lock() {
    const lease = tryLock();
    if (!lease) throw new Error("平台浏览器正在其他会话中使用，请先在原窗口结束浏览。");
    return lease;
  }

  return {
    channel: browserChannel(root),
    verification: {
      set(platform: string, state: "pending" | "recovered" | undefined) {
        const signal = signals.find(({ id }) => id === platform);
        if (!signal) return;
        try {
          if (state) writeFileSync(signal.path, state, { mode: 0o600 });
          else rmSync(signal.path, { force: true });
        } catch {
          console.error("无法共享验证提示，请在原窗口检查。");
        }
      },
      external() {
        const pending: string[] = [];
        const recovered: string[] = [];
        for (const { id, path } of signals) {
          try {
            (readFileSync(path, "utf8") === "recovered" ? recovered : pending).push(id);
          } catch (error) {
            if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
              throw error;
          }
        }
        if (!pending.length && !recovered.length) return { platforms: pending, recovered };
        using lease = tryLock();
        // Ignore leftovers if the owner crashed.
        return lease ? { platforms: [], recovered: [] } : { platforms: pending, recovered };
      },
    },
    status(): "idle" | "saved" | "external" {
      if (existsSync(lockFile)) {
        using lease = tryLock();
        if (!lease) return "external";
      }
      return existsSync(profile) ? "saved" : "idle";
    },
    async launch() {
      const lease = lock();
      try {
        clearSignals();
        const context = await chromium.launchPersistentContext(profile, {
          headless,
          viewport: null,
          locale: "zh-CN",
          acceptDownloads: false,
        });
        context.once("close", () => {
          clearSignals();
          lease.close();
        });
        return context;
      } catch (error) {
        lease.close();
        throw error;
      }
    },
    async clear() {
      const lease = lock();
      await rm(profile, { recursive: true, force: true }).finally(() => lease.close());
    },
  };
}

import { existsSync, mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { dataDirectory } from "@rent-sift/catalog";
import { chromium } from "patchright";

export function browserProfile(directory = dataDirectory(), headless = false) {
  const root = join(directory, "rent-sift-chromium");
  const profile = join(root, "profile");
  const lockFile = join(root, "lock.sqlite3");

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
    status(): "idle" | "saved" | "external" {
      if (existsSync(lockFile)) {
        const lease = tryLock();
        if (!lease) return "external";
        lease.close();
      }
      return existsSync(profile) ? "saved" : "idle";
    },
    async launch() {
      const lease = lock();
      try {
        const context = await chromium.launchPersistentContext(profile, {
          headless,
          viewport: null,
          locale: "zh-CN",
          acceptDownloads: false,
        });
        context.once("close", () => lease.close());
        return context;
      } catch (error) {
        lease.close();
        throw error;
      }
    },
    async clear() {
      const lease = lock();
      try {
        await rm(profile, { recursive: true, force: true });
      } finally {
        lease.close();
      }
    },
  };
}

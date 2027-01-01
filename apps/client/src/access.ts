import type { Catalog } from "@rent-sift/catalog";
import { platforms } from "@rent-sift/platforms";
import type { PageReport } from "@rent-sift/platforms/browser";

const minimumBackoff = 60_000;
const navigationInterval = 5_000;

function limited(platform: string, until: number): PageReport {
  const retryAfterSeconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  return {
    platform,
    state: "rate_limited",
    retryAfterSeconds,
    message: retryAfterSeconds
      ? `平台限流，请至少等待 ${retryAfterSeconds} 秒，再手动检查原窗口。`
      : "平台限流，采集已暂停。请在原站处理后确认。",
  };
}

export class PlatformAccess {
  #catalog: () => Catalog;
  #unsaved = new Map<string, number>();

  constructor(catalog: () => Catalog) {
    this.#catalog = catalog;
  }

  pause(platform: string, retryAfter?: string) {
    const now = Date.now();
    const deadline =
      retryAfter && /^\d+$/.test(retryAfter)
        ? now + Number(retryAfter) * 1000
        : Date.parse(retryAfter ?? "");
    const until = Math.max(
      now + minimumBackoff,
      Number.isSafeInteger(deadline) ? deadline : 0,
      this.#unsaved.get(platform) ?? 0,
    );
    try {
      this.#catalog().pause(platform, until);
      this.#unsaved.delete(platform);
    } catch (error) {
      this.#unsaved.set(platform, until);
      console.error("共享平台冷却时间写入失败", error);
    }
  }

  confirm(platform: string) {
    const db = this.#catalog();
    const pending = this.#unsaved.get(platform);
    if (pending) {
      db.pause(platform, pending);
      this.#unsaved.delete(platform);
    }
    db.confirmResume(platform, Date.now());
  }

  limit(platform: string, db = this.#catalog()): PageReport | undefined {
    const until = Math.max(this.#unsaved.get(platform) ?? 0, db.blockedUntil(platform));
    return until ? limited(platform, until) : undefined;
  }

  reserve(platform: string): PageReport | undefined {
    const result = this.#catalog().reserveNavigation(platform, Date.now(), navigationInterval);
    if (!result) return undefined;
    if ("blockedUntil" in result) return limited(platform, result.blockedUntil);
    const retryAfterSeconds = Math.ceil(result.wait / 1000);
    return {
      platform,
      state: "busy",
      retryAfterSeconds,
      message: `打开过于频繁，请等 ${retryAfterSeconds} 秒。`,
    };
  }

  pauses(db = this.#catalog()) {
    return platforms.flatMap(({ id }) => this.limit(id, db) ?? []);
  }
}

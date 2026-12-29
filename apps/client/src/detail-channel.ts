import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join, win32 } from "node:path";

const pipe = (id: string) => win32.join("\\\\.\\pipe", "rent-sift-" + id);

// Only the browser profile owner listens. Use a local pipe, never a TCP port.
// The only request is a saved listing URL, checked again by the owner.
export function detailChannel(root: string) {
  const windows = process.platform === "win32";
  const socket = join(root, "detail.sock");
  const marker = join(root, "detail.pipe");
  const unavailable = "无法连接已打开的平台浏览器。请保留原窗口，可从房源详情复制链接。";

  return {
    async listen(open: (url: string) => Promise<void>) {
      const server = createServer({ maxHeaderSize: 4096 }, (req, res) => {
        const url = req.headers["x-rent-sift-listing"];
        if (req.method !== "POST" || typeof url !== "string") {
          res.writeHead(400).end();
          return;
        }
        void open(url).then(
          () => res.writeHead(204).end(),
          (error: unknown) =>
            res.writeHead(409).end(error instanceof Error ? error.message : "请检查原窗口。"),
        );
      });
      const id = randomUUID();
      if (!windows) rmSync(socket, { force: true });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(windows ? pipe(id) : socket, resolve);
      });
      if (windows) {
        try {
          writeFileSync(marker, id, { mode: 0o600 });
        } catch (error) {
          server.close();
          throw error;
        }
      }
      return () => {
        server.close();
        if (windows) rmSync(marker, { force: true });
      };
    },

    open(url: string) {
      return new Promise<void>((resolve, reject) => {
        const fail = () => reject(new Error(unavailable));
        let path = socket;
        if (windows) {
          try {
            const id = readFileSync(marker, "utf8").trim();
            if (!/^[\da-f-]{36}$/.test(id)) throw new Error(unavailable);
            path = pipe(id);
          } catch {
            fail();
            return;
          }
        }
        const req = request(
          {
            socketPath: path,
            method: "POST",
            agent: false,
            headers: { "x-rent-sift-listing": url },
          },
          (res) => {
            let message = "";
            res.setEncoding("utf8");
            res.on("data", (chunk: string) => {
              message += chunk;
            });
            res.once("error", fail);
            res.once("end", () =>
              res.statusCode === 204 ? resolve() : reject(new Error(message || unavailable)),
            );
          },
        );
        req.once("error", fail);
        req.setTimeout(35_000, () => req.destroy());
        req.end();
      });
    },
  };
}

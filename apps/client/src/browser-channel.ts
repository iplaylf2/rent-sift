import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { join, win32 } from "node:path";

const pipe = (id: string) => win32.join("\\\\.\\pipe", "rent-sift-" + id);

type Action = { listing: string } | { verification: string };

export function browserChannel(root: string) {
  const windows = process.platform === "win32";
  const socket = join(root, "browser.sock");
  const marker = join(root, "browser.pipe");
  const unavailable = "无法连接平台浏览器，请检查原窗口。";

  return {
    async listen(handle: (action: Action) => Promise<void>) {
      const server = createServer({ maxHeaderSize: 4096 }, (req, res) => {
        const url = req.headers["x-rent-sift-listing"];
        const platform = req.headers["x-rent-sift-verification"];
        const action =
          typeof url === "string"
            ? { listing: url }
            : typeof platform === "string"
              ? { verification: platform }
              : undefined;
        if (req.method !== "POST" || !action) {
          res.writeHead(400).end();
          return;
        }
        handle(action).then(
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

    async send(action: Action) {
      let path = socket;
      if (windows) {
        const id = await readFile(marker, "utf8").catch((cause: unknown) => {
          throw new Error(unavailable, { cause });
        });
        if (!/^[\da-f-]{36}$/.test(id)) throw new Error(unavailable);
        path = pipe(id);
      }
      return new Promise<void>((resolve, reject) => {
        const fail = () => reject(new Error(unavailable));
        const req = request(
          {
            socketPath: path,
            method: "POST",
            agent: false,
            headers:
              "listing" in action
                ? { "x-rent-sift-listing": action.listing }
                : { "x-rent-sift-verification": action.verification },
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

import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "patchright";

const directory = import.meta.dirname;
const configuration = {
  mcpServers: {
    "rent-sift": {
      command: process.execPath,
      args: [join(directory, "main.js")],
    },
  },
};

if (!process.argv.includes("--config-only") && !existsSync(chromium.executablePath())) {
  console.log("正在下载 Chromium…");
  const installer = new URL("cli.js", import.meta.resolve("patchright/package.json"));
  execFileSync(process.execPath, [fileURLToPath(installer), "install", "chromium", "--no-shell"], {
    stdio: "inherit",
  });
}

const path = join(directory, "rent-sift.mcp.json");
writeFileSync(path, `${JSON.stringify(configuration, null, 2)}\n`);
console.log(`设置完成，请打开 Rent-Sift。\n可选的 MCP 配置文件位于 ${path}`);

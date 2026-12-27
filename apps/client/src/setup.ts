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
  console.log("首次使用需要下载 Chromium，完成后会生成 MCP 配置。");
  const installer = new URL("cli.js", import.meta.resolve("patchright/package.json"));
  execFileSync(process.execPath, [fileURLToPath(installer), "install", "chromium", "--no-shell"], {
    stdio: "inherit",
  });
}

const extension =
  process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "command" : "sh";
const path = join(directory, "rent-sift.mcp.json");
const json = JSON.stringify(configuration, null, 2);
writeFileSync(path, `${json}\n`);
console.log(
  `运行 Rent-Sift.${extension} 打开本地房源库。\n\n可选的 MCP 配置已生成于 ${path}。需要接入外部 Agent 时合并以下配置，移动目录后重新运行设置。\n\n${json}`,
);

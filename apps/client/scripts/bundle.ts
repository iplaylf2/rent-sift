import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pnpm = process.env.npm_execpath;
assert.ok(pnpm, "请从仓库根目录运行 pnpm bundle");
const windows = process.platform === "win32";
const name = `rent-sift-${process.platform}-${process.arch}`;
const output = resolve("dist");
mkdirSync(output, { recursive: true });
using temp = mkdtempDisposableSync(join(output, ".build-"));
const stage = join(temp.path, name);
const modules = join(stage, "node_modules");
const compiled = join(temp.path, "compiled");
const deployed = join(temp.path, "production");
const tsc = fileURLToPath(new URL("bin/tsc", import.meta.resolve("typescript/package.json")));
execFileSync(
  process.execPath,
  [tsc, "-p", "apps/client/tsconfig.release.json", "--outDir", compiled],
  { stdio: "inherit" },
);

// Use the workspace lockfile. A flat installation keeps the archive usable on Windows without symlinks.
execFileSync(
  pnpm,
  [
    "--filter",
    "@rent-sift/client",
    "--config.node-linker=hoisted",
    "deploy",
    "--prod",
    "--offline",
    deployed,
  ],
  { stdio: "inherit" },
);
cpSync(join(deployed, "node_modules"), modules, {
  recursive: true,
  filter: (file) =>
    !basename(file).startsWith(".") &&
    basename(file) !== "@rent-sift" &&
    !/\.(?:ts|mts|cts|map)$/.test(file),
});
cpSync(join(compiled, "apps/client/src"), stage, { recursive: true });
writeFileSync(join(stage, "package.json"), JSON.stringify({ type: "module", private: true }));
const rentals = join(modules, "@rent-sift/rentals");
cpSync(join(compiled, "packages/rentals/src"), rentals, { recursive: true });
writeFileSync(
  join(rentals, "package.json"),
  JSON.stringify({ type: "module", exports: "./listings.js" }),
);

const node = windows ? "node.exe" : "node";
copyFileSync(process.execPath, join(stage, node));
const bin = dirname(process.execPath);
const license = [join(bin, "LICENSE"), join(bin, "../LICENSE")].find(existsSync);
assert.ok(license, "Node license not found");
copyFileSync(license, join(stage, "NODE-LICENSE.txt"));
copyFileSync(join(modules, "@opentelemetry/api/LICENSE"), join(stage, "Apache-2.0.txt"));
copyFileSync("apps/client/USAGE.md", join(stage, "README.md"));
if (windows) {
  writeFileSync(
    join(stage, "setup.cmd"),
    '@echo off\r\nchcp 65001 >nul\r\n"%~dp0node.exe" "%~dp0setup.js"\r\npause\r\n',
  );
} else {
  const launcher = process.platform === "darwin" ? "setup.command" : "setup.sh";
  writeFileSync(
    join(stage, launcher),
    '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./node setup.js\n',
    { mode: 0o755 },
  );
}

const archive = `${name}.${windows ? "zip" : "tar.gz"}`;
const path = join(output, archive);
execFileSync("tar", [windows ? "-acf" : "-czf", path, "-C", temp.path, name]);

// Test the actual archive from a different directory, without the workspace on the module path.
using check = mkdtempDisposableSync(join(tmpdir(), "rent-sift check-"));
execFileSync("tar", ["-xf", path, "-C", check.path]);
const unpacked = join(check.path, name);
execFileSync(join(unpacked, node), [join(unpacked, "setup.js"), "--config-only"]);
const config = JSON.parse(readFileSync(join(unpacked, "rent-sift.mcp.json"), "utf8"));
const { command, args } = config.mcpServers["rent-sift"];
assert.equal(command, realpathSync(join(unpacked, node)));
const response = execFileSync(command, args, {
  cwd: unpacked,
  timeout: 15000,
  input: `${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "package-check", version: "1" },
    },
  })}\n`,
  encoding: "utf8",
});
assert.equal(JSON.parse(response).result.serverInfo.name, "rent-sift");
const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
writeFileSync(`${path}.sha256`, `${hash}  ${archive}\n`);
console.log(`已验证安装包 ${path}`);

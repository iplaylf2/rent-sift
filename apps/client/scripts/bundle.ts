import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { type } from "arktype";

import { version } from "../src/version.ts";
import { buildUI } from "./ui.ts";

const pnpm = process.env.npm_execpath;
assert.ok(pnpm, "请从仓库根目录运行 pnpm bundle");
if (process.env.GITHUB_REF_TYPE === "tag")
  assert.equal(process.env.GITHUB_REF_NAME, `v${version}`, "发布标签与客户端版本不匹配");
const windows = process.platform === "win32";
const name = `rent-sift-${version}-${process.platform}-${process.arch}`;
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

// Windows archives must work without symlinks.
execFileSync(
  pnpm,
  [
    "--filter",
    "@rent-sift/client",
    "--config.node-linker=hoisted",
    "deploy",
    "--prod",
    "--frozen-lockfile",
    "--prefer-offline",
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
writeFileSync(
  join(stage, "package.json"),
  JSON.stringify({ type: "module", private: true, version }),
);
const manifest = type({
  name: "string",
  type: "'module'",
  exports: { "[string]": /^\.\/src\/(?:[\w-]+\/)*[\w-]+\.ts$/ },
});
for (const folder of readdirSync(join(compiled, "packages"))) {
  const pkg = manifest.assert(
    JSON.parse(readFileSync(join("packages", folder, "package.json"), "utf8")),
  );
  assert.equal(pkg.name, `@rent-sift/${folder}`);
  const target = join(modules, pkg.name);
  cpSync(join(compiled, "packages", folder, "src"), target, { recursive: true });
  const exports = Object.fromEntries(
    Object.entries(pkg.exports).map(([key, path]) => [
      key,
      path.replace("./src/", "./").replace(/\.ts$/, ".js"),
    ]),
  );
  writeFileSync(join(target, "package.json"), JSON.stringify({ type: pkg.type, exports }));
}
await buildUI(join(stage, "ui"));

const node = windows ? "node.exe" : "node";
copyFileSync(process.execPath, join(stage, node));
const bin = dirname(process.execPath);
const license = [join(bin, "LICENSE"), join(bin, "../LICENSE")].find(existsSync);
assert.ok(license, "Node license not found");
copyFileSync(license, join(stage, "NODE-LICENSE.txt"));
copyFileSync(join(modules, "@opentelemetry/api/LICENSE"), join(stage, "Apache-2.0.txt"));
copyFileSync("LICENSE", join(stage, "LICENSE"));
copyFileSync("apps/client/USAGE.md", join(stage, "README.md"));
for (const [file, entry] of [
  ["setup", "setup.js"],
  ["Rent-Sift", "desktop.js"],
] as const) {
  if (windows) {
    const pause = file === "setup" ? "pause" : "if errorlevel 1 pause";
    writeFileSync(
      join(stage, `${file}.cmd`),
      `@echo off\r\nchcp 65001 >nul\r\n"%~dp0node.exe" "%~dp0${entry}"\r\n${pause}\r\n`,
    );
  } else {
    const suffix = process.platform === "darwin" ? "command" : "sh";
    writeFileSync(
      join(stage, `${file}.${suffix}`),
      `#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./node ${entry}\n`,
      { mode: 0o755 },
    );
  }
}

const archive = `${name}.${windows ? "zip" : "tar.gz"}`;
const path = join(output, archive);
for (const file of readdirSync(stage, { recursive: true, encoding: "utf8" })) {
  assert.doesNotMatch(
    basename(file),
    /^(?:\.env(?:\..*)?|\.local|.*\.sqlite3(?:-.*)?|rent-sift-chromium|Cookies|History|Login Data)$/i,
    "安装包包含本机配置、数据库或浏览器数据",
  );
}
const create = windows ? ["-acf"] : ["--numeric-owner", "-czf"];
if (!windows && execFileSync("tar", ["--version"], { encoding: "utf8" }).includes("GNU tar")) {
  create.unshift("--owner=0", "--group=0");
}
execFileSync("tar", [...create, path, "-C", temp.path, name]);

// Unpack outside the workspace so its node_modules cannot mask missing dependencies.
using check = mkdtempDisposableSync(join(tmpdir(), "rent-sift check-"));
execFileSync("tar", ["-xf", path, "-C", check.path]);
const unpacked = join(check.path, name);
const env = { ...process.env, RENT_SIFT_DATA_DIR: join(check.path, "data") };
execFileSync(join(unpacked, node), [join(unpacked, "setup.js"), "--config-only"]);
const command = realpathSync(join(unpacked, node));
const args = [realpathSync(join(unpacked, "main.js"))];
assert.deepEqual(JSON.parse(readFileSync(join(unpacked, "rent-sift.mcp.json"), "utf8")), {
  mcpServers: { "rent-sift": { command, args } },
});
const response = execFileSync(command, args, {
  cwd: unpacked,
  env,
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
assert.partialDeepStrictEqual(JSON.parse(response), {
  jsonrpc: "2.0",
  id: 1,
  result: { serverInfo: { name: "rent-sift", version } },
});
for (const file of ["index.html", "app.js", "commands.js", "app.css", "licenses.md"])
  assert.ok(existsSync(join(unpacked, "ui", file)));
execFileSync(
  command,
  [
    "--input-type=module",
    "-e",
    `
  import assert from "node:assert/strict";
  import { Catalog, dataDirectory } from "@rent-sift/catalog";
  import { browserChannel } from "./browser-channel.js";
  import "./desktop.js";
  using db = new Catalog();
  db.search();

  // Exercise Windows named pipes and Unix sockets without launching Chromium.
  const action = { verification: "lianjia" };
  let received;
  const stop = await browserChannel(dataDirectory()).listen(async message => {
    received = message;
  });
  try {
    await browserChannel(dataDirectory()).send(action);
    assert.deepEqual(received, action);
  } finally {
    stop();
  }
`,
  ],
  { cwd: unpacked, env, timeout: 15000 },
);
const hash = createHash("sha256").update(readFileSync(path)).digest("hex");
writeFileSync(`${path}.sha256`, `${hash}  ${archive}\n`);
console.log(`已验证安装包 ${path}`);

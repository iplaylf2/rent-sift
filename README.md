# Rent Sift

Rent Sift 是供**外部 Agent** 调用的本地租房工具。它通过 MCP stdio 提供浏览器和房源筛选能力。你选择使用哪个 Agent 和模型，项目不运行模型或自主规划任务。

## 直接使用

下载与你的操作系统和 CPU 架构匹配的发布包，完整解压后运行设置脚本。包内自带 Node.js 和生产依赖。首次使用会下载 Patchright 配套的 Chromium，并生成 `rent-sift.mcp.json`。将其中的服务配置合并到你使用的 MCP 客户端即可。详见[随包说明](apps/client/USAGE.md)。

## 人工接管

每个 MCP 连接使用一个独立的可见浏览器会话。你可以随时在原窗口切换区域、设置条件、登录或完成验证。窗口关闭或连接断开后临时登录状态会释放。采集结果会返回给连接的客户端，请按需选择模型和客户端。

| 工具              | 行为                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `list_platforms`  | 返回平台标识和示例地址，按目标城市选择列表网址。                                                                             |
| `open_rentals`    | 按 `url` 打开我爱我家、链家等已注册平台的 HTTPS 租房列表。复用已打开的页面。                                                 |
| `collect_rentals` | 只读取本次会话中已加载的列表，按详情链接去重。可传 `{"maxRent":4500,"keyword":"整租"}`。指定预算时排除未明确标注月租的房源。 |
| `close_browser`   | 结束浏览时关闭会话，验证期间请保留窗口。                                                                                     |

客户端不自动翻页、刷新、重试或提交验证。并发打开请求和同一平台五秒内的新导航会收到 `busy`。这些是客户端的保守默认值，不能保证网站不触发风控。

- `needs_human` 表示页面跳转、登录或验证提示、访问被拒等情况。请外部 Agent 暂停该平台，等你在原标签页完成操作并确认后，再调用 `collect_rentals`。仍能识别到验证提示的页面不会返回房源。
- `rate_limited` 表示收到 HTTP 429。当前连接对该平台至少冷却 60 秒，若服务器的 `Retry-After` 更长则按该值等待。到期后由人确认页面，不自动重试。
- `unrecognized` 或 `unavailable` 表示没有识别到房源或无法读取页面。请人工检查，不应把它当作没有符合条件的房源。

## 开发

在仓库根目录使用 pnpm 12。运行时和包管理器版本由 [package.json](package.json) 指定。

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm check
pnpm test:browser
```

`pnpm check` 执行格式、静态检查、类型检查和单元测试。浏览器测试在无头 Chromium 中使用合成页面。支持自动安装系统依赖的 Linux 环境可用 `pnpm browser:install --with-deps`。

开发时可用以下 MCP 配置，替换仓库绝对路径即可。

```json
{
  "mcpServers": {
    "rent-sift": {
      "command": "pnpm",
      "args": ["--dir", "/path/to/rent-sift", "--silent", "mcp"]
    }
  }
}
```

- [packages/rentals](packages/rentals/src/listings.ts) 管理平台规则、房源格式和筛选逻辑。新增平台时注册条目并补充页面测试。
- [apps/client](apps/client/src/main.ts) 提供 MCP 服务，管理 Patchright 会话和人工接管状态。
- [moon](.moon/workspace.yml) 按项目依赖图运行任务，TypeScript 任务按语言继承。可运行 `pnpm exec moon projects` 或 `pnpm exec moon run client:test`。
- 初版的分支流程和变更原则见 [AGENTS.md](AGENTS.md)。

## 打包与分发

运行 `pnpm bundle`，在 `dist/` 得到当前系统架构的压缩包和 SHA-256 校验文件。打包使用锁文件中的生产依赖，在独立临时目录解压并验证配置生成和 MCP 握手。

[Bundle 工作流](.github/workflows/bundle.yml) 支持手动运行和推送 `v*` 标签触发，分别构建 Windows、macOS 和 Linux 产物。下载对应构建产物后，将内部的压缩包及校验文件分发给用户即可。工作流不会自动对外发布。

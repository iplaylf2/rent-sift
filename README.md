# Rent Sift

Rent Sift 是本地租房筛选客户端。用可见的 Patchright 浏览器打开我爱我家、链家的租房列表，手动确认后保存到本机。桌面端可以离线筛选、收藏、比较平台报价并跟踪租金变化。需要 AI 协助时，由你选择的外部 Agent 通过 MCP 调用工具。

## 开始使用

使用与你的系统和 CPU 架构匹配的分发包，完整解压，运行 `setup` 后打开 `Rent-Sift`。首次设置时联网下载 Chromium。空库可点「浏览示例」试用，不会写入真实房源。分系统启动步骤、数据位置、备份和隐私说明见[随包指南](apps/client/USAGE.md)。

从源码运行需要 pnpm 12 和图形桌面。根目录 [package.json](package.json) 指定运行时和包管理器版本。

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm desktop
```

## 外部 Agent

分发包会生成 `rent-sift.mcp.json`。开发时可以改用下面的配置，把路径换成仓库绝对路径。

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

| 工具              | 行为                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_platforms`  | 返回已注册平台标识和示例地址。按目标城市选择列表网址。                                                                                                  |
| `open_rentals`    | 接收 `url`，打开或复用对应平台的 HTTPS 租房列表。                                                                                                       |
| `collect_rentals` | 读取当前会话已加载的列表，返回匹配的房源明细。默认只保存这些匹配项。可传 `{"maxRent":4500,"keyword":"整租","save":false}` 临时查看。                    |
| `analyze_rentals` | 只读本地汇总。支持 `city`、`platform`、`keyword`、`minRent`、`maxRent`、`starred`、`reduced`，例如 `{"city":"杭州","platform":"5i5j","reduced":true}`。 |
| `close_browser`   | 关闭此次 MCP 会话的采集窗口，释放临时登录状态。                                                                                                         |

### 人工接管

桌面和各 MCP 连接分别持有可见浏览器，共用同一用户的本机房源库与平台冷却时间。程序只在显式请求时打开列表。请勿让 Agent 自动翻页、刷新、重复尝试或代填验证。

- `needs_human` 表示出现登录、验证、访问被拒或跳转等情况。暂停该平台，保留原窗口。由用户操作并回到列表，确认后再调用 `collect_rentals`。
- `rate_limited` 表示收到 HTTP 429。该平台至少冷却 60 秒，若服务器的 `Retry-After` 更长则继续等待。到期后由人检查页面。
- `busy` 表示当前有并发打开请求，或同一平台上次导航未满 5 秒。可以继续使用现有页面。上述措施不能保证平台永远不触发风控。
- `unrecognized` 或 `unavailable` 表示页面尚未识别或读取失败，请人工检查。此时无法判断页面实际有多少房源。

## 开发与验证

- [平台适配](packages/rentals/src/listings.ts) 管理域名、城市、列表和详情规则，解析月租并筛选。新增平台时注册条目并补充合成页面测试。
- [本地房源库](packages/catalog/src/catalog.ts) 负责事务、租金历史、查询和平台冷却。数据库和桌面技术的取舍见[本地分析设计](docs/local-analysis.md)。
- [SolidJS 2 桌面界面](apps/renderer/src/app.tsx) 单独声明浏览器依赖，通过[桌面命令](apps/client/src/commands.ts)访问本机能力。开发、浏览器测试和分发包共用 [Vite 配置](apps/renderer/vite.config.ts)。
- [Node 宿主](apps/client/src/window.ts)校验命令并执行查询，与 [MCP 服务](apps/client/src/main.ts) 复用同一套采集流程。`@rent-sift/client` 对界面只开放类型入口，命令名决定参数和返回类型。
- [moon](.moon/workspace.yml) 按项目依赖图调度任务。运行 `pnpm exec moon projects` 查看项目，或用 `pnpm exec moon run catalog:test` 单独测试房源库。分支与迭代约定见 [AGENTS.md](AGENTS.md)。

| 命令                | 用途                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm fix`          | 先用 Oxlint 安全修复，再用 Oxfmt 排版、整理导入和包清单。                                                                                     |
| `pnpm lint`         | 执行类型感知的规则检查，使用适合[编程 Agent](https://oxc.rs/docs/guide/usage/coding-agents) 的逐行诊断，遇到警告即失败。                      |
| `pnpm check`        | 本地和 CI 共用的只读检查，涵盖 Oxlint、Oxfmt、依赖检查、TypeScript 和单元测试。                                                               |
| `pnpm check:deps`   | [Knip](knip.json) 用常规和严格模式检查未使用文件、导出与依赖。[dependency-cruiser](.dependency-cruiser.ts) 检查循环引用、模块解析和分层约束。 |
| `pnpm test`         | 运行 [Vitest](vitest.config.ts) 单元测试。可以追加路径筛选，例如 `pnpm test packages/catalog`。                                               |
| `pnpm test:watch`   | 在编辑期间按变更重跑相关单元测试。                                                                                                            |
| `pnpm test:browser` | 运行 Vitest 集成测试，在无头 Chromium 中用合成页面验证采集和桌面交互。                                                                        |
| `pnpm build`        | 用 Vite 将桌面界面构建到 `apps/renderer/dist/`。`pnpm desktop` 会自动执行此步骤。                                                             |

只改一个文件时，可依次运行 `pnpm lint:fix apps/renderer/src/app.tsx`、`pnpm format apps/renderer/src/app.tsx`。支持自动安装系统依赖的 Linux 环境可运行 `pnpm browser:install --with-deps`。

## 打包与分发

运行 `pnpm bundle`，在 `dist/` 得到当前系统架构的压缩包和 SHA-256 校验文件。打包脚本编译 TypeScript，内置桌面资源、Node.js 和生产依赖，然后在独立临时目录解压，验证配置生成、MCP 握手、桌面模块和数据库查询。

[Bundle 工作流](.github/workflows/bundle.yml) 可手动运行，也可通过推送 `v*` 标签触发。Windows、macOS 和 Linux 各自在对应的系统上构建。产物为未签名的便携包，工作流不会自动对外发布。

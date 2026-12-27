# Rent Sift

在本机用 AI Agent 协助浏览和筛选租房信息。Agent 通过 MCP 打开独立的 Patchright 浏览器，你可以在窗口中选择区域、调整条件、登录或完成验证。采集时，Agent 汇总已打开的租房列表，按房源详情链接去重，再按月租和关键词筛选。

## 本地运行

准备 pnpm 12，在仓库根目录运行以下命令。pnpm 会按照 [package.json](package.json) 选择包管理器和 Node.js 版本。

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm check
pnpm test:browser
```

浏览需要图形桌面和 Chromium 的系统依赖。在支持自动安装依赖的 Linux 发行版上可使用 `pnpm browser:install --with-deps`。`pnpm check` 执行格式、静态检查、类型检查和单元测试。`pnpm test:browser` 在无头 Chromium 中使用本地构造的页面，不访问租房网站。

## 连接 Agent

在支持 stdio 的 MCP 客户端中配置以下进程，把路径替换为仓库的绝对路径。进程启动后等待 MCP 请求，首次打开列表时才启动浏览器。

```json
{
  "mcpServers": {
    "rent-sift": {
      "command": "pnpm",
      "args": ["--dir", "/path/to/rent-sift", "--silent", "agent"]
    }
  }
}
```

示例请求

> 打开我爱我家和链家的杭州租房列表。等我选好区域后，汇总两个标签页里月租不超过 4500 元的整租房源，保留原始链接。

| 工具              | 用法                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `list_platforms`  | 查看平台标识和示例地址，按目标城市选择列表网址。                                                      |
| `open_rentals`    | 传入 `url`，每次在新标签页打开一个支持的 HTTPS 租房列表。                                             |
| `collect_rentals` | 读取当前各标签页中已加载的房源。可传 `maxRent` 和 `keyword`，如 `{"maxRent":4500,"keyword":"整租"}`。 |
| `close_browser`   | 关闭本次会话的浏览器，释放临时登录状态。                                                              |

结果包含各页的读取状态、筛选前的条数和筛选后的房源。价格区间、非月租和面议记为未知，设置预算后会排除。相同房源在不同平台的链接会分别保留。

浏览器使用独立的临时会话。采集工具会把房源数据返回给调用它的 MCP 客户端，请按需选择客户端和模型。项目不保存房源历史或登录凭据。

## 开发

- [packages/rentals](packages/rentals/src/listings.ts) 维护平台匹配规则、页面选择器、房源格式和筛选逻辑。新增平台时注册一个条目，补充对应页面测试。平台数量和城市列表没有写死在 Agent 中。
- [apps/agent](apps/agent/src/main.ts) 负责 MCP 工具和浏览器生命周期。工具协议与模型供应商无关。
- [moon](.moon/workspace.yml) 发现项目并按依赖图执行任务。`pnpm exec moon projects` 查看项目，`pnpm exec moon run agent:test` 运行指定任务及其依赖。TypeScript 任务按语言继承，其他语言可以独立配置工具链和任务。
- 初版的分支流程、变更原则和验证要求见 [AGENTS.md](AGENTS.md)。

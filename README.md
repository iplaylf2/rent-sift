# Rent Sift

本地租房筛选客户端，支持我爱我家和链家。可直接使用桌面端，也可通过 MCP 接入外部 Agent。安装、采集和备份见[随包指南](apps/client/USAGE.md)。

## 从源码运行

需要 pnpm 和图形桌面。

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm desktop
```

开发时可将 `pnpm --dir /path/to/rent-sift --silent mcp` 配为 MCP stdio 启动命令，路径换成仓库绝对路径。

桌面端与 MCP 必须能独立启动、同时读写同一份房源库，因此选用 [SQLite WAL](https://sqlite.org/wal.html)，无需常驻数据库进程。桌面界面复用采集所需的 Chromium，单独开进程隔离租房网站。

运行 `pnpm bundle` 在 `dist/` 生成当前平台的便携包和校验文件。跨平台构建见 [Bundle 工作流](.github/workflows/bundle.yml)。

## 领域模型与平台接入

[`@rent-sift/rentals`](packages/rentals/src/listings.ts) 用 `Rental` 表示可筛选的出租信息，`Listing` 再附加平台标识和详情链接。找房偏好独立于平台，首次使用时为空。[`@rent-sift/catalog`](packages/catalog/src/catalog.ts) 在本机保存挂牌、租金历史和偏好，按详情链接去重。

接入新的列表网站时，在 [`@rent-sift/platforms`](packages/platforms/src/platforms.ts) 注册城市映射、网址规则、列表选择器和 `readCard`。适配器把网站字段转换为 `Rental`，无法确定的月租、出租方式或居室数填 `null`。用[合成页面](apps/client/test/browser.integration.ts)验证筛选与入库。平台适配和房源库都依赖领域模型，彼此独立。

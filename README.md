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

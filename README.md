# Rent Sift

本地租房筛选工具，支持桌面端和外部 Agent。[安装、采集、分享与备份](apps/client/USAGE.md)

## 在图形桌面下从源码运行

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm desktop
```

MCP stdio 启动命令为 `pnpm --dir /path/to/rent-sift --silent mcp`，请使用仓库绝对路径。

`pnpm bundle` 在 `dist/` 生成当前平台的便携包和校验文件。[跨平台构建](.github/workflows/bundle.yml)

## 许可证

[BSD 3-Clause](LICENSE)

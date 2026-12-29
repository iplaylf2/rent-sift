# Rent Sift

本地租房筛选工具。桌面端和外部 Agent 共享本机房源库和找房偏好，可先后使用同一份平台登录资料。[安装、采集与备份](apps/client/USAGE.md)

## 从源码运行

在图形桌面下运行

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm desktop
```

开发时可将 `pnpm --dir /path/to/rent-sift --silent mcp` 配为 MCP stdio 启动命令，路径换成仓库绝对路径。

用 `pnpm bundle` 在 `dist/` 生成当前平台的便携包和校验文件。[跨平台构建](.github/workflows/bundle.yml)

接入新平台时，在[平台注册表](packages/platforms/src/platforms.ts)把卡片转换为 [Rental](packages/rentals/src/listings.ts)。无法确定的月租、出租方式和居室数填 `null`。

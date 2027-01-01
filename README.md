# Rent Sift

在本机采集、筛选和比较链家、我爱我家的租房信息。[使用指南](apps/client/USAGE.md) · [BSD 3-Clause](LICENSE)

## 从源码运行

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm desktop
```

桌面端需要图形环境。MCP stdio 客户端用 `pnpm --dir /path/to/rent-sift --silent mcp`，替换为仓库绝对路径。

## 发布

`pnpm bundle` 将当前平台的便携包和校验文件写入 `dist/`。手动运行[工作流](.github/workflows/check.yml)可获取各平台产物。发布时更新[客户端版本](apps/client/src/version.ts)，推送对应的 `v` 标签。

更新 Action 使用完整版本号，运行 [`gh actions-lock`](https://github.com/github/gh-actions-lock) 并审查、提交 [actions.lock](.github/workflows/actions.lock)。

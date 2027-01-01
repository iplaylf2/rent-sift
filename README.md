# Rent Sift

在本机采集、筛选和比较链家、我爱我家的租房信息。[安装、使用与升级](apps/client/USAGE.md) · [BSD 3-Clause](LICENSE)

## 从源码运行

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm desktop
```

MCP stdio 用 `pnpm --dir /path/to/rent-sift --silent mcp`，路径换成仓库绝对路径。

## 发布

`pnpm bundle` 在 `dist/` 生成本机平台的便携包和校验文件。要获取全部平台的产物，手动运行 [Check](.github/workflows/check.yml) 或推送与[客户端版本](apps/client/src/version.ts)对应的 `v` 标签。

更新 Action 时使用完整版本号，运行 [`gh actions-lock`](https://github.com/github/gh-actions-lock) 后审查并提交 [actions.lock](.github/workflows/actions.lock)。

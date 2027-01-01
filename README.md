# Rent Sift

在本机采集、筛选和比较链家、我爱我家的租房信息。[安装、采集、分享、Agent 接入与备份](apps/client/USAGE.md)

## 在图形桌面下从源码运行

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm desktop
```

MCP stdio 启动命令为 `pnpm --dir /path/to/rent-sift --silent mcp`，请使用仓库绝对路径。

## 打包与发布

`pnpm bundle` 在 `dist/` 生成当前平台的便携包和校验文件。缓存不全时需联网。发布前更新[客户端版本](apps/client/src/version.ts)，再推送对应的 `v` 标签。

[工作流](.github/workflows/check.yml)在草稿 PR 转为正式评审时启动跨平台检查。手动运行或推送版本标签可下载各平台产物。

更新 Action 时使用完整版本号，运行 [`gh actions-lock`](https://github.com/github/gh-actions-lock)，一并审查和提交 [actions.lock](.github/workflows/actions.lock)。

## 许可证

[BSD 3-Clause](LICENSE)

# Rent Sift

在本机采集、筛选和比较链家、我爱我家的租房信息。[安装、采集、分享、Agent 接入与备份](apps/client/USAGE.md)

## 在图形桌面下从源码运行

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm desktop
```

MCP stdio 启动命令为 `pnpm --dir /path/to/rent-sift --silent mcp`，请使用仓库绝对路径。

## 检查与打包

发往 `main` 的草稿 PR 只在 Linux 上运行 `pnpm check`。转为正式评审后，[完整检查](.github/workflows/check.yml)会在 Windows、macOS 和 Linux 上运行 `pnpm check`、`pnpm test:browser` 和 `pnpm bundle`。

更新 GitHub Actions 时，在工作流中填写完整版本号（如 `@v7.0.1`），再运行 [`gh actions-lock`](https://github.com/github/gh-actions-lock) 生成 [actions.lock](.github/workflows/actions.lock)。审查并一起提交这两个文件。

`pnpm bundle` 在 `dist/` 生成当前平台的便携包和校验文件。打包优先使用缓存，缺少依赖或校验元数据时需联网。手动运行完整检查或推送版本标签时还会上传便携包。发布前更新[客户端版本](apps/client/src/version.ts)，标签须与之对应（如 `v0.1.0`）。

## 许可证

[BSD 3-Clause](LICENSE)

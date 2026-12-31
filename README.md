# Rent Sift

在本机采集、筛选和比较链家、我爱我家的租房信息。[安装、采集、分享、Agent 接入与备份](apps/client/USAGE.md)

## 在图形桌面下从源码运行

```sh
pnpm install --frozen-lockfile
pnpm browser:install
pnpm desktop
```

MCP stdio 启动命令为 `pnpm --dir /path/to/rent-sift --silent mcp`，请使用仓库绝对路径。

`pnpm bundle` 在 `dist/` 生成当前平台的便携包和校验文件。打包优先使用缓存，缺少依赖或校验元数据时需联网。

[跨平台检查](.github/workflows/check.yml)在发往 `main` 的 PR 上验证 Windows、macOS 和 Linux。手动运行或推送版本标签时还会上传便携包。发布前更新[客户端版本](apps/client/src/version.ts)，标签须与之对应（如 `v0.1.0`）。

## 许可证

[BSD 3-Clause](LICENSE)

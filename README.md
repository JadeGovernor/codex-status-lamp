# Codex Status Lamp

一个只监控明确加入的 Codex 对话的四态状态灯：

- 灰色：已监控但尚未开始，或连接中断。
- 绿色：Codex 正在推进，不需要你。
- 黄色：Codex 正在等你处理。
- 红色：已达到完成条件，并记录了完成依据。

完整产品说明见 [docs/product.md](docs/product.md)，安装与部署见
[docs/setup.md](docs/setup.md)。

## 组成

- `local/`：Mac 上的状态服务、Codex hooks、Bark 提醒和 MCP 工具。
- `apps/pwa/`：由 GitHub Pages 提供的 iPhone 主屏幕网页 App。
- `.github/workflows/offline-watch.yml`：GitHub Actions 定时检查 Mac 是否失联。
- `worker/`：保留的 Cloudflare 中继备选实现；当前离线环境使用 GitHub 加密状态流。

凭证、Bark device key 和明文任务状态都不会提交到本仓库。手机访问的项目内容使用
AES-GCM 加密；ntfy 只搬运几秒更新的密文，Bark 负责即时提醒，公开 GitHub issue
保存同样的密文供失联兜底检查。

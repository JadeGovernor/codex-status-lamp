# Codex Status Lamp

一个只监控明确加入的 Codex 对话的四态状态灯：

- 灰色：已监控但尚未开始，或连接中断。
- 绿色：Codex 正在推进，不需要你。
- 黄色：Codex 正在等你处理。
- 红色：已达到完成条件，并记录了完成依据。

完整产品说明见 [docs/product.md](docs/product.md)，安装与部署见
[docs/setup.md](docs/setup.md)。

## 组成

- `local/`：Mac 上的状态服务、Codex hooks 和 MCP 工具。
- `worker/`：Cloudflare 上很小的一份在线中继，保存状态并调用 Bark。
- `apps/pwa/`：由 GitHub Pages 提供的 iPhone 主屏幕网页 App。

凭证、Bark device key 和当前任务状态都不会提交到本仓库。

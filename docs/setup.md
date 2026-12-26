# 安装与部署

第一版由三部分组成。代码都在本仓库，密钥都不在仓库。

## 1. 部署 Cloudflare 在线中继

安装 Wrangler 后，在 `worker/` 中登录并部署：

```bash
npx wrangler login
npx wrangler deploy --config worker/wrangler.toml
```

为 Worker 设置三个 secret。`AGENT_TOKEN` 和 `READ_TOKEN` 由本机
`~/.config/codex-status-lamp/secrets.json` 生成；不要在终端输出或提交它们：

```bash
jq -r .agentToken ~/.config/codex-status-lamp/secrets.json |
  npx wrangler secret put AGENT_TOKEN --config worker/wrangler.toml
jq -r .readToken ~/.config/codex-status-lamp/secrets.json |
  npx wrangler secret put READ_TOKEN --config worker/wrangler.toml
jq -r .barkDeviceKey ~/.config/codex-status-lamp/secrets.json |
  npx wrangler secret put BARK_DEVICE_KEY --config worker/wrangler.toml
```

把 `apps/pwa/config.js` 的 `apiBase` 改为 Worker 的公开 HTTPS 地址，提交并推送。
密钥只存在 Cloudflare Worker secret 和权限为 `600` 的本机配置文件中。

## 2. 配置与安装 Mac 服务

```bash
npm install
npm run setup
npm run install:hooks
npm run test-push
```

安装脚本只新增自己的 hooks、MCP server 和 LaunchAgent，保留已有配置，并在第一次修改前
保存 `.codex-status-lamp.bak` 备份。

后台服务在绿灯或黄灯项目存在时持有 `caffeinate -i -s` 电源断言。它保持系统与
网络清醒，不要求屏幕常亮。MacBook 仍需插电且开盖；合盖后的电池休眠不被强行阻止。

## 3. 配对 iPhone

1. 在 iPhone 的 App Store 安装 Bark，并允许通知。
2. 从 Bark 首页复制“测试 URL”，运行 `npm run set-bark` 并在终端本地粘贴整条 URL；
   命令会自动取出其中的 device key。
3. Safari 打开 GitHub Pages 地址，分享 → 添加到主屏幕。
4. 在 Mac 运行 `npm run print-pairing`，在已经添加到主屏幕的 App 中输入 8 位一次性配对码。

二维码用于直接打开 Safari 版本；已安装的主屏幕 App 使用手动输入配对码最稳妥，
因为 iOS 会分隔 Safari 与独立网页 App 的本地存储。

手机获得只读 token，只可以读取项目状态，不能修改状态，也不能触发任何 Codex 操作。

## 4. 在 Codex 中加入项目

重新打开 Codex，进入“方法论述”对话并说：

> 把这个对话添加到状态灯。

以后在另一个 Codex 对话中说相同的话即可添加。取消监控：

> 把当前对话从状态灯移除。

仅对已加入的对话传递状态变化。普通对话不会出现在手机，也不会发送通知。

## 运行时文件

- `~/.config/codex-status-lamp/state.json`：本机项目状态，权限 `600`。
- `~/.config/codex-status-lamp/secrets.json`：本机 token 与 Bark key，权限 `600`。
- `~/.config/codex-status-lamp/config.json`：服务地址等非敏感配置。
- `~/Library/LaunchAgents/com.jadegovernor.codex-status-lamp.plist`：LaunchAgent。

在线中继仅保存项目别名、灯色、简短原因、完成依据和时间，不读取或保存 Codex
对话正文。

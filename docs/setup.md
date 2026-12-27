# 安装与使用

当前个人部署使用 GitHub Pages、GitHub 加密状态流和 Bark，不依赖 Cloudflare。

## 1. Mac 本地服务

```bash
npm install
npm run install:hooks
```

安装脚本只新增自己的 hooks、MCP server 和 LaunchAgent，保留已有配置，并在第一次修改前
保存 `.codex-status-lamp.bak` 备份。

后台服务在绿灯或黄灯项目存在时持有 `caffeinate -i -s` 电源断言。Mac 仍需插电且开盖；
屏幕可以自动关闭和锁定。

## 2. 安装并绑定 Bark

1. 从 App Store 安装 Bark，并允许通知。
2. 打开 Bark，找到首页的“测试 URL”。它类似
   `https://api.day.app/随机字符/测试`。
3. 复制整条测试 URL，不需要手工截取任何内容。
4. 在项目根目录运行 `npm run set-bark`，粘贴整条 URL 并按回车。

命令会自动保存 device key、同步 GitHub Actions secret、重启本地服务，并发送一条
“绑定成功”测试通知。

## 3. 固定手机网页 App

1. 用 iPhone Safari 打开
   [https://jadegovernor.github.io/codex-status-lamp/](https://jadegovernor.github.io/codex-status-lamp/)
2. 点击 Safari 底部分享按钮。
3. 选择“添加到主屏幕”。
4. 从主屏幕打开“状态灯”。

独立网页 App 与 Safari 的本地存储可能分开，因此访问码应在主屏幕 App 中输入。

## 4. 配对手机

在项目根目录运行：

```bash
npm run print-pairing
```

终端会显示类似 `ABCDE-FGHJK-MNPQR-STUVW` 的 20 字符访问码。将整串（可以包含横线）
输入到主屏幕“状态灯”App。

访问码使用 PBKDF2-SHA256 派生 AES-256-GCM 密钥。公开 issue 中只能看见密文、活动标记
和心跳时间。手机只有只读解密能力，不能修改状态，也不能执行 Codex 操作。

打开的状态页从 ntfy 的加密主题读取最近一次密文，状态改变后通常在几秒内更新。
ntfy 只承担密文传输，不需要安装 ntfy App 或注册账号；Bark 仍是独立的即时提醒渠道。

## 5. 添加项目

重新打开 Codex，进入“方法论述”对话并说：

> 把这个对话添加到状态灯。

如果对话标题无法自动读取，可以再说：

> 把这个对话在状态灯里改名为方法论述。

以后在另一个 Codex 对话中说相同的话即可添加。取消监控：

> 把当前对话从状态灯移除。

仅对已加入的对话传递状态变化。普通对话不会出现在手机，也不会发送通知。

## 状态规则

- 刚添加：灰灯，等待开始。
- Codex 开始处理：绿灯。
- 请求权限、等待回答或回合停下但未完成：黄灯。
- 通过状态工具提交完成依据：红灯。
- 绿灯或黄灯活动期间 Mac 超过约 3 分钟没有心跳：手机显示灰灯。

GitHub Actions 每 5 分钟检查一次活动项目的失联状态并发送 Bark 灰灯提醒；这个兜底
提醒可能有几分钟的调度延迟。PWA 打开时会直接根据心跳时间更及时地变灰。

## 运行时文件

- `~/.config/codex-status-lamp/state.json`：本机项目状态，权限 `600`。
- `~/.config/codex-status-lamp/secrets.json`：访问码与 Bark key，权限 `600`。
- `~/.config/codex-status-lamp/config.json`：同步模式等配置。
- `~/Library/LaunchAgents/com.jadegovernor.codex-status-lamp.plist`：LaunchAgent。
- `https://github.com/JadeGovernor/codex-status-lamp/issues/1`：公开的加密状态流。

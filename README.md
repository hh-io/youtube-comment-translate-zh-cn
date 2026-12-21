# YouTube 评论原生翻译强制简体中文

解决 YouTube 评论区把外语翻译成繁体中文、在纯简体评论上显示多余翻译按钮、以及纯繁体评论没有简繁转换按钮的问题。

## 功能

- **强制原生翻译输出简体中文**：拦截 `/youtubei/v1/comment/perform_comment_action` 请求（兼容 `fetch`、`XMLHttpRequest` 与 **gzip 压缩请求体**），无损改写 Protobuf action token 中的目标语言为 `zh-CN`，并同步修正 `context.client.hl`。
- **修正按钮文案**：将 `翻译成中文（台湾/香港/澳门/繁体）` 及对应的繁体/英文文案统一改为 `翻译成中文（简体）` / `Translate to Chinese (Simplified)`。
- **自动隐藏纯简体评论上的多余翻译按钮**：基于 OpenCC 检测，仅在未翻译状态下隐藏纯简体评论的多余按钮；翻译外语评论后的「查看原文」按钮保持正常显示。
- **繁体评论本地 OpenCC 繁转简**：为没有原生翻译按钮的繁体中文评论补充 `转为简体中文` / `查看原文（本地繁转简）` 按钮（支持港台词汇转换），懒加载且不修改 `innerHTML`（兼容 YouTube Trusted Types）。
- **桌面端与移动端**：同时匹配 `www.youtube.com` 与 `m.youtube.com`。

## 安装方式

### Safari（wBlock / Userscripts）

1. 推荐使用 **wBlock** 的「文件」导入本仓库的 `youtube-comment-zhcn.user.js`（或直接通过 GitHub Raw 链接以 URL 方式添加），确保 `@require` 依赖 `opencc-js` 被完整拉取并缓存。
2. 确认 Safari **设置 → 扩展** 中已启用对应扩展，并允许在 `youtube.com` 运行。
3. 在 wBlock 中点击「应用更改」，整页刷新 YouTube。

### Chrome / Edge / Firefox（Tampermonkey / Violentmonkey）

直接安装本仓库的 `youtube-comment-zhcn.user.js`（Raw 链接或拖入扩展管理页）。

## 排查

在 YouTube 页面打开浏览器开发者控制台执行：

```js
window.__ytForceZhCNStatus()
```

返回示例：

```js
{ version: '1.4.1', openccLoaded: true, nativeBtns: 12, hiddenNativeBtns: 3, localT2SBtns: 2 }
```

- 如果 `openccLoaded` 为 `false`，说明管理器没有加载 `@require` 的 `opencc-js` 依赖（在 wBlock 中改为通过「文件」或「URL」导入 `.user.js` 文件即可）。
- 如果 `hiddenNativeBtns` 和 `localT2SBtns` 都为 `0`，先确认页面已经加载了简体/繁体中文评论。

## 本地测试

需要 Node.js 24+，无第三方 npm 依赖：

```bash
npm test
```

## 已知限制

- 原生翻译改写依赖 YouTube 内部 `perform_comment_action` 接口的 Protobuf 字段结构（`field 1 = 22`, `field 31.4 = targetLang`）。若 YouTube 调整内部协议，脚本会自动无感回退到原生请求，不会影响页面正常使用。
- 仅修改 `zh-CN` 目标语言与页面显示文案，不调用任何外部翻译 API。

## License

[MIT](./LICENSE)

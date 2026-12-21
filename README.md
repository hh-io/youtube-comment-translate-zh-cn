# YouTube 评论翻译强制简体中文

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/version-1.4.1-green.svg)](https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js)
[![Memory](https://img.shields.io/badge/RAM-%3C%201%20MB-brightgreen.svg)](#核心亮点)
[![Userscript](https://img.shields.io/badge/Userscript-Cross--Browser-orange.svg)](#安装方式)

> **[点击一键安装 `.user.js` 脚本](https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js)**（支持 Tampermonkey 油猴 / Violentmonkey 暴力猴 / ScriptCat 脚本猫 / Safari wBlock 等）

Force YouTube comment native translation to **Simplified Chinese (`zh-CN`)** instead of Traditional Chinese (`zh-TW`), hide redundant translate buttons on Simplified Chinese comments, and add local **OpenCC** Traditional-to-Simplified conversion. Lightweight (`< 1 MB` RAM), zero external translation APIs, and works across all major desktop & mobile browsers.

---

## 解决什么问题

平时看繁体中文视频比较多时，YouTube 会把评论区里的原生翻译按钮自动变成「翻译成中文（台湾）」，点翻译后输出繁体字；与此同时，纯简体评论上还可能出现多余的翻译按钮，而繁体评论又没有直接转成简体的入口。

装上这个脚本后，YouTube 评论区会统一回到顺手的简体中文体验：

- 外语评论点原生翻译 → **强制输出简体中文（`zh-CN`）**
- 翻译按钮文案 → 统一显示为 **`翻译成中文（简体）`** / **`Translate to Chinese (Simplified)`**
- 纯简体评论 → **自动隐藏多余的翻译按钮**
- 繁体评论 → **补充本地一键 `转为简体中文` 按钮**

## 核心亮点

- **极低内存占用（< 1 MB）**：脚本本身约 32 KB，没有常驻后台进程、不轮询页面，`opencc-js` 按需懒加载，日常刷视频几乎零性能损耗。
- **不挑浏览器、不挑管理器**：标准 `.user.js` 用户脚本，兼容 **Chrome / Edge / Firefox / Safari（macOS & iOS）** 等主流浏览器，支持 **Tampermonkey（油猴）/ Violentmonkey（暴力猴）/ ScriptCat（脚本猫）/ Safari wBlock / Userscripts**。同时匹配桌面端 `www.youtube.com` 与移动端 `m.youtube.com`。
- **零外部翻译 API、无追踪**：只改写 YouTube 原生翻译请求的目标语言参数，繁转简完全在本地执行，不上传评论内容、不消耗第三方翻译额度、无广告埋点。
- **安全回退机制**：仅在协议结构匹配时改写请求；如果 YouTube 未来调整内部接口，脚本会自动无感回退到原生请求，不影响正常浏览。

## 安装方式

### Chrome / Edge / Firefox（油猴 / 暴力猴 / 脚本猫）

1. 确保浏览器已安装 **Tampermonkey（油猴）**、**Violentmonkey（暴力猴）** 或 **ScriptCat（脚本猫）**。
2. 点击下方链接即可自动拉起管理器安装（已配置 `@updateURL` / `@downloadURL`，后续可自动更新）：
   - **[一键安装 youtube-comment-translate-zh-cn.user.js](https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js)**
3. 刷新 YouTube 页面即可生效。

### Safari（macOS / iOS — wBlock / Userscripts）

1. 在 **wBlock** 中通过 **URL** 添加以下地址（推荐，便于后续更新），或下载本仓库的 `youtube-comment-translate-zh-cn.user.js` 后通过「文件」导入，确保 `@require` 依赖 `opencc-js` 被完整拉取并缓存：
   ```text
   https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js
   ```
   *(若使用 **Userscripts** 扩展，将 `.user.js` 文件放入脚本目录即可。)*
2. 确认 Safari **设置 → 扩展** 中已启用对应扩展，并允许在 `youtube.com` 上运行。
3. 在 wBlock 中点击「应用更改」，然后整页刷新 YouTube。

## 功能详解

- **强制原生翻译输出简体中文**：拦截 `/youtubei/v1/comment/perform_comment_action` 请求（兼容 `fetch`、`XMLHttpRequest` 与 **gzip 压缩请求体**），无损改写 Protobuf action token 中的目标语言为 `zh-CN`，并同步修正 `context.client.hl`。
- **修正按钮文案**：将 `翻译成中文（台湾/香港/澳门/繁体）` 及对应的繁体/英文文案统一改为 `翻译成中文（简体）` / `Translate to Chinese (Simplified)`。
- **自动隐藏纯简体评论上的多余翻译按钮**：基于 OpenCC 检测，仅在未翻译状态下隐藏纯简体评论的多余按钮；翻译外语评论后的「查看原文」按钮保持正常显示。
- **繁体评论本地 OpenCC 繁转简**：为没有原生翻译按钮的繁体中文评论补充 `转为简体中文` / `查看原文（本地繁转简）` 按钮（支持港台词汇转换），懒加载且不修改 `innerHTML`（兼容 YouTube Trusted Types）。
- **桌面端与移动端全覆盖**：同时匹配 `https://www.youtube.com/*` 与 `https://m.youtube.com/*`。

## 状态排查

在 YouTube 页面打开浏览器开发者控制台，执行：

```js
window.__ytForceZhCNStatus()
```

返回示例：

```js
{ version: '1.4.1', openccLoaded: true, nativeBtns: 12, hiddenNativeBtns: 3, localT2SBtns: 2 }
```

- 如果 `openccLoaded` 为 `false`，说明管理器没有加载 `@require` 的 `opencc-js` 依赖（在 wBlock 中改为通过「URL」或「文件」导入 `.user.js` 即可）。
- 如果 `hiddenNativeBtns` 和 `localT2SBtns` 都为 `0`，先确认当前页面已经加载了简体/繁体中文评论。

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

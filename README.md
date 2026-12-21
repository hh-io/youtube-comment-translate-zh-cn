# YouTube 评论翻译强制简体中文

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/version-1.4.2-green.svg)](https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js)
[![Greasy Fork](https://img.shields.io/badge/Greasy%20Fork-%E5%AE%89%E8%A3%85-670000.svg)](https://greasyfork.org/zh-CN/scripts/612250-youtube-%E8%AF%84%E8%AE%BA%E7%BF%BB%E8%AF%91%E5%BC%BA%E5%88%B6%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87)
[![Memory](https://img.shields.io/badge/RAM-%3C%201%20MB-brightgreen.svg)](#特点)
[![Userscript](https://img.shields.io/badge/Userscript-Cross--Browser-orange.svg)](#安装方式)

> **一键安装**：[Greasy Fork（推荐）](https://greasyfork.org/zh-CN/scripts/612250-youtube-%E8%AF%84%E8%AE%BA%E7%BF%BB%E8%AF%91%E5%BC%BA%E5%88%B6%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87) · [GitHub Raw 直装 `.user.js`](https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js)（支持油猴 / 暴力猴 / 脚本猫 / Safari Userscripts / wBlock）

平时看繁体视频较多时，YouTube 会把评论区翻译默认变成「翻译成中文（台湾）」（繁体字），还会给纯简体评论显示多余的翻译按钮。装上本脚本即可让评论区原生翻译强制输出**简体中文（`zh-CN`）**。

A lightweight (`< 1 MB` RAM, `@grant none`) cross-browser userscript that forces YouTube comment native translation into Simplified Chinese (`zh-CN`) instead of Traditional Chinese (`zh-TW`), hides redundant translate buttons on Simplified Chinese comments, and adds local OpenCC Traditional-to-Simplified conversion — no dedicated translation extension or third-party translation API required.

## 特点

- **强制原生翻译为简体中文**：外语评论点击翻译直接输出 `zh-CN`，并统一将「翻译成中文（台湾/香港/繁体）」按钮文案修正为「翻译成中文（简体）」。
- **顺手处理简繁评论**：自动隐藏纯简体评论上的多余翻译按钮（翻译后的「查看原文」不受影响）；为繁体评论补充本地一键 `转为简体中文` 按钮（支持港台用词转换）。
- **轻量且无需专用扩展（< 1 MB）**：直接复用已有的脚本管理器即可，无需另装常驻后台的独立翻译插件；单文件约 32 KB，OpenCC 按需懒加载。
- **零权限、纯原生接口**：声明 `@grant none`（零脚本管理器特权），仅复用 YouTube 原生翻译与本地 OpenCC 词库，不调用任何第三方翻译 API，无需 Key，无广告、无追踪。
- **不挑浏览器**：标准 `.user.js` 用户脚本，同时适配桌面端（`www.youtube.com`）与移动端（`m.youtube.com`）。

## 安装方式

### Chrome / Edge / Firefox（油猴 / 暴力猴 / 脚本猫）

1. 安装 **Tampermonkey（油猴）**、**Violentmonkey（暴力猴）** 或 **ScriptCat（脚本猫）**。
2. 打开 **[Greasy Fork 页面](https://greasyfork.org/zh-CN/scripts/612250-youtube-%E8%AF%84%E8%AE%BA%E7%BF%BB%E8%AF%91%E5%BC%BA%E5%88%B6%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87)** 点击「安装此脚本」（或直接点击 **[GitHub Raw 脚本](https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js)** 一键安装，均支持自动更新）。
3. 刷新 YouTube 即可生效。

### Safari（macOS / iOS）

- **使用 Userscripts**：下载 `youtube-comment-translate-zh-cn.user.js`（或直接保存上方 Raw 链接）放入 Userscripts 脚本目录，在 Safari **设置 → 扩展** 中开启 Userscripts 并允许 `youtube.com`，刷新页面即可。
- **使用 wBlock**：打开 wBlock，通过「URL」添加下方链接（或下载后通过「文件」导入，确保自动拉取 `opencc-js` 依赖），在 Safari **设置 → 扩展** 中允许 `youtube.com`，点击「应用更改」并整页刷新 YouTube。

```text
https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js
```

<details>
<summary>技术原理、状态排查与本地测试</summary>

- **实现原理与回退**：拦截 `/youtubei/v1/comment/perform_comment_action`（兼容 `fetch`、`XMLHttpRequest` 与 gzip 压缩请求体），改写目标语言为 `zh-CN` 并同步 `context.client.hl`；若 YouTube 调整内部协议会自动无感回退，不影响正常使用。繁体转简体在本地通过 `opencc-js` 完成且不修改 `innerHTML`（兼容 Trusted Types）。
- **状态排查**：在 YouTube 控制台执行 `window.__ytForceZhCNStatus()`；若 `openccLoaded` 为 `false`，说明 `@require` 的 `opencc-js` 未加载（Safari 用户请确认通过 URL 或导入 `.user.js` 文件而非手贴代码）。
- **本地测试**：Node.js 24+，无第三方依赖，运行 `npm test`。

</details>

## License

[MIT](./LICENSE)

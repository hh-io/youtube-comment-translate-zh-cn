// ==UserScript==
// @name         YouTube 评论翻译强制简体中文
// @name:zh-CN   YouTube 评论翻译强制简体中文
// @name:zh-TW   YouTube 留言翻譯強制簡體中文
// @name:en      YouTube Comment Translate to Simplified Chinese (zh-CN)
// @namespace    https://github.com/hh-io/youtube-comment-translate-zh-cn
// @version      1.4.2
// @description       修复 YouTube 评论区默认翻译成中文（台湾/繁体）的问题：强制原生翻译输出简体中文（zh-CN），隐藏简体评论多余翻译按钮，为繁体评论补充本地 OpenCC 繁转简。支持油猴/暴力猴/脚本猫/Safari wBlock & Userscripts，全浏览器通用，内存占用 < 1MB。
// @description:zh-CN 修复 YouTube 评论区默认翻译成中文（台湾/繁体）的问题：强制原生翻译输出简体中文（zh-CN），隐藏简体评论多余翻译按钮，为繁体评论补充本地 OpenCC 繁转简。支持油猴/暴力猴/脚本猫/Safari wBlock & Userscripts，全浏览器通用，内存占用 < 1MB。
// @description:zh-TW 修復 YouTube 留言區預設翻譯成中文（台灣/繁體）的問題：強制原生翻譯輸出簡體中文（zh-CN），隱藏簡體留言多餘翻譯按鈕，為繁體留言補充本地 OpenCC 繁轉簡。支援油猴/暴力猴/腳本貓/Safari wBlock & Userscripts，全瀏覽器通用，記憶體佔用 < 1MB。
// @description:en    Force YouTube comment native translation to Simplified Chinese (zh-CN) instead of Traditional Chinese (zh-TW), hide redundant translate buttons on Simplified Chinese comments, and add local OpenCC Traditional-to-Simplified conversion. Lightweight (< 1MB RAM) & cross-browser.
// @author       hh-io
// @license      MIT
// @homepageURL  https://github.com/hh-io/youtube-comment-translate-zh-cn
// @supportURL   https://github.com/hh-io/youtube-comment-translate-zh-cn/issues
// @downloadURL  https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js
// @updateURL    https://raw.githubusercontent.com/hh-io/youtube-comment-translate-zh-cn/main/youtube-comment-translate-zh-cn.user.js
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @require      https://cdn.jsdelivr.net/npm/opencc-js@1.4.2/dist/umd/t2cn.js
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  if (win.__ytForceZhCNInstalled) return;
  win.__ytForceZhCNInstalled = true;

  const VERSION = '1.4.2';
  const TARGET_LANG = 'zh-CN';
  const ACTION_TRANSLATE = 22;
  const API_PATH = '/youtubei/v1/comment/perform_comment_action';
  const DEBUG = false;

  const BTN_SEL = [
    'ytd-tri-state-button-view-model',
    '#translate-button',
    'ytd-comment-view-model tp-yt-paper-button',
    'ytm-tri-state-button-view-model',
    'ytm-comment-renderer button',
    'ytm-comment-view-model button',
  ].join(', ');

  const COMMENT_SEL = [
    'ytd-comment-view-model',
    'ytd-comment-renderer',
    'ytm-comment-view-model',
    'ytm-comment-renderer',
  ].join(', ');

  const NATIVE_TRANSLATE_SEL = [
    'ytd-tri-state-button-view-model',
    '#translate-button',
    'ytm-tri-state-button-view-model',
    '.comment-translate-button',
  ].join(', ');

  const CONTENT_TEXT_SEL = '#content-text, .comment-text';
  const ACTION_BAR_SEL =
    '#action-buttons, ytd-comment-action-buttons-renderer, .comment-action-buttons, ytm-comment-action-buttons-renderer';
  const T2S_BTN_CLASS = 'yt-zhcn-local-t2s-btn';
  const HIDDEN_NATIVE_CLASS = 'yt-zhcn-hidden-native-btn';
  const IGNORED_ZONE_SEL = '#movie_player, ytd-player, ytd-live-chat-frame, #chatframe';

  const CJK_RE = /[\u4e00-\u9fff]/;
  const CJK_GLOBAL_RE = /[\u4e00-\u9fff]/g;
  const KANA_GLOBAL_RE = /[\u3040-\u30ff]/g;
  const CONSECUTIVE_KANA_RE = /[\u3040-\u30ff]{2,}/;
  const HANGUL_RE = /[\uac00-\ud7af]/;
  const OTHER_LETTER_GLOBAL_RE = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0600-\u06FF\u0E00-\u0E7F]/g;
  const OTHER_WORD_GLOBAL_RE = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0600-\u06FF\u0E00-\u0E7F]+/g;

  const NATIVE_TRANSLATE_TEXT_RE = /翻[译譯]成|查看原文|檢視原文|Translate to|See original/i;
  const UNTRANSLATED_BTN_RE = /翻[译譯]成|Translate to/i;
  const TRANSLATED_BTN_RE = /查看原文|檢視原文|See original/i;

  // 网络层会将所有评论翻译动作强制改写为 zh-CN，按钮文案需同步统一，避免文案与实际翻译结果割裂
  const LABEL_RULES = [
    {
      re: /翻[译譯]成(?!中文（简体）)(?:中文\s*[（(][^）)]*[）)]|[^\s（(]+(?:\s*[（(][^）)]*[）)])?)/g,
      to: '翻译成中文（简体）',
    },
    {
      re: /Translate to (?!Chinese \(Simplified\))[A-Za-z]+(?: [A-Za-z]+)*(?: \([^)]+\))?/gi,
      to: 'Translate to Chinese (Simplified)',
    },
  ];

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  /* ---------- 本地 OpenCC 繁转简（懒加载且未就绪时允许后续重试） ---------- */
  let detectConverter = null;
  let convertConverter = null;

  function ensureOpenCC() {
    if (detectConverter && convertConverter) return true;

    const lib = typeof OpenCC !== 'undefined' ? OpenCC : win.OpenCC || globalThis.OpenCC;
    if (!lib || typeof lib.Converter !== 'function') return false;

    // 检测阶段用单字映射（tw/t -> cn），避免把大陆简体常用词（如“影片”“支援”）误判为繁体
    if (!detectConverter) {
      for (const from of ['tw', 't']) {
        try {
          detectConverter = lib.Converter({ from, to: 'cn' });
          break;
        } catch {
          // 尝试下一个配置
        }
      }
    }

    // 真正转换时优先用 twp -> cn，同时转换港台惯用词（如 軟體->软件、伺服器->服务器）
    if (!convertConverter) {
      for (const from of ['twp', 'tw', 't']) {
        try {
          convertConverter = lib.Converter({ from, to: 'cn' });
          break;
        } catch {
          // 尝试下一个配置
        }
      }
    }

    return Boolean(detectConverter && convertConverter);
  }

  function cleanCommentText(text) {
    return text
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/@(?:[^\s@]+(?=\s)|[\w.-]+)/g, ' ')
      .replace(/#[A-Za-z0-9_-]+/g, ' ');
  }

  // 区分真正的日韩评论与夹带“の”或颜文字单假名（如 ヽ(✿ﾟ▽ﾟ)ノ、(つ✧ω✧)つ）的中文评论
  function hasForeignKanaOrHangul(cleaned, cjkCount) {
    if (HANGUL_RE.test(cleaned)) return true;
    const kanaMatches = cleaned.match(KANA_GLOBAL_RE);
    if (!kanaMatches) return false;
    if (CONSECUTIVE_KANA_RE.test(cleaned)) return true;
    return cjkCount < 4 || kanaMatches.length > 2 || cjkCount < kanaMatches.length * 2;
  }

  function isPureSimplifiedChinese(text, hasTraditional) {
    if (!text || hasTraditional) return false;
    const cleaned = cleanCommentText(text);
    if (!CJK_RE.test(cleaned)) return false;

    const cjkCount = (cleaned.match(CJK_GLOBAL_RE) || []).length;
    if (hasForeignKanaOrHangul(cleaned, cjkCount)) return false;

    const otherLetters = (cleaned.match(OTHER_LETTER_GLOBAL_RE) || []).length;
    if (otherLetters === 0) return true;
    if (cjkCount < 4) return false;
    if (otherLetters <= 4) return true;

    // 放行中文为主且仅夹带 1~2 个专有名词（如 YouTube / MacBook Pro）的评论，保留真正的外语混杂评论按钮
    const foreignWords = (cleaned.match(OTHER_WORD_GLOBAL_RE) || []).length;
    return foreignWords <= 2 && cjkCount >= otherLetters;
  }

  /* ---------- GZIP 编解码（处理 YouTube 压缩 POST 请求体） ---------- */
  function isGzipBytes(bytes) {
    return Boolean(bytes && bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b);
  }

  async function gunzipToText(bytes) {
    const ds = new win.DecompressionStream('gzip');
    const stream = new win.Blob([bytes]).stream().pipeThrough(ds);
    return new win.Response(stream).text();
  }

  async function gzipText(str) {
    const cs = new win.CompressionStream('gzip');
    const stream = new win.Blob([encoder.encode(str)]).stream().pipeThrough(cs);
    const buf = await new win.Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function bodyToBytes(body) {
    if (body instanceof win.ArrayBuffer || body instanceof ArrayBuffer) {
      return new Uint8Array(body);
    }
    if (ArrayBuffer.isView(body)) {
      return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    }
    if (body && typeof body.arrayBuffer === 'function') {
      return new Uint8Array(await body.arrayBuffer());
    }
    return null;
  }

  /* ---------- 轻量无损 Protobuf 读写 ---------- */
  function readVarint(buf, offset) {
    let bigVal = 0n;
    let shift = 0n;
    let i = offset;
    while (i < buf.length) {
      const byteIdx = i - offset;
      if (byteIdx >= 10) return null;
      const b = buf[i++];
      if (byteIdx === 9 && b > 1) return null;
      bigVal |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) {
        const val = bigVal <= 0x1fffffffffffffn ? Number(bigVal) : -1;
        return { val, next: i };
      }
      shift += 7n;
    }
    return null;
  }

  function writeVarint(n) {
    const out = [];
    let x = n >>> 0;
    while (x >= 0x80) {
      out.push((x & 0x7f) | 0x80);
      x >>>= 7;
    }
    out.push(x);
    return new Uint8Array(out);
  }

  function parseFields(buf) {
    const fields = [];
    let i = 0;
    while (i < buf.length) {
      const tagStart = i;
      const tagRes = readVarint(buf, i);
      if (!tagRes || tagRes.val <= 0) return null;
      i = tagRes.next;
      const tag = tagRes.val;
      const fieldNum = Math.floor(tag / 8);
      const wireType = tag & 7;
      if (fieldNum <= 0) return null;
      const rawTag = buf.subarray(tagStart, i);

      if (wireType === 0) {
        const vStart = i;
        const vRes = readVarint(buf, i);
        if (!vRes) return null;
        i = vRes.next;
        fields.push({ fieldNum, wireType, rawTag, rawVal: buf.subarray(vStart, i), varintVal: vRes.val });
      } else if (wireType === 1) {
        if (i + 8 > buf.length) return null;
        fields.push({ fieldNum, wireType, rawTag, rawVal: buf.subarray(i, i + 8) });
        i += 8;
      } else if (wireType === 2) {
        const lenRes = readVarint(buf, i);
        if (!lenRes || lenRes.val < 0) return null;
        i = lenRes.next;
        const len = lenRes.val;
        if (i + len > buf.length) return null;
        fields.push({ fieldNum, wireType, rawTag, data: buf.subarray(i, i + len) });
        i += len;
      } else if (wireType === 5) {
        if (i + 4 > buf.length) return null;
        fields.push({ fieldNum, wireType, rawTag, rawVal: buf.subarray(i, i + 4) });
        i += 4;
      } else {
        return null;
      }
    }
    return fields;
  }

  function encodeFields(fields) {
    const parts = [];
    let total = 0;
    for (const f of fields) {
      parts.push(f.rawTag);
      total += f.rawTag.length;
      if (f.wireType === 2) {
        const lenBytes = writeVarint(f.data.length);
        parts.push(lenBytes, f.data);
        total += lenBytes.length + f.data.length;
      } else {
        parts.push(f.rawVal);
        total += f.rawVal.length;
      }
    }
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) {
      out.set(p, pos);
      pos += p.length;
    }
    return out;
  }

  function rewriteAction(actionStr) {
    if (typeof actionStr !== 'string' || !actionStr) return actionStr;
    try {
      const hasPct = actionStr.includes('%');
      const decodedStr = hasPct ? decodeURIComponent(actionStr) : actionStr;

      // 拆开判断字符集与 `=` 填充，避免带 `%3D` 的 URL-safe token 被误转成标准 Base64
      const hasStdChars = /[+/]/.test(decodedStr);
      const hasUrlSafeChars = /[-_]/.test(decodedStr);
      const useStdB64 = hasStdChars && !hasUrlSafeChars;
      const hasPadding = decodedStr.endsWith('=');

      let b64 = decodedStr.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';

      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

      const outer = parseFields(bytes);
      if (!outer) return actionStr;

      const isTranslate = outer.some(
        (f) => f.fieldNum === 1 && f.wireType === 0 && f.varintVal === ACTION_TRANSLATE
      );
      if (!isTranslate) return actionStr;

      const f31 = outer.find((f) => f.fieldNum === 31 && f.wireType === 2);
      if (!f31) return actionStr;

      const inner = parseFields(f31.data);
      if (!inner) return actionStr;

      const f4 = inner.find((f) => f.fieldNum === 4 && f.wireType === 2);
      if (!f4) return actionStr;

      const curLang = decoder.decode(f4.data);
      if (curLang === TARGET_LANG) return actionStr;

      f4.data = encoder.encode(TARGET_LANG);
      f31.data = encodeFields(inner);
      const outBytes = encodeFields(outer);

      let outBin = '';
      for (let i = 0; i < outBytes.length; i += 0x8000) {
        outBin += String.fromCharCode.apply(null, outBytes.subarray(i, i + 0x8000));
      }

      let outB64 = btoa(outBin);
      if (!useStdB64) {
        outB64 = outB64.replace(/\+/g, '-').replace(/\//g, '_');
      }
      if (!hasPadding) {
        outB64 = outB64.replace(/=+$/, '');
      }

      if (DEBUG) {
        console.log(`[YT-Force-zhCN] 已改写翻译目标语言: ${curLang} -> ${TARGET_LANG}`);
      }
      return hasPct ? encodeURIComponent(outB64) : outB64;
    } catch (err) {
      if (DEBUG) console.warn('[YT-Force-zhCN] rewriteAction failed:', err);
      return actionStr;
    }
  }

  function rewritePayloadText(rawBody) {
    if (typeof rawBody !== 'string' || !rawBody) return null;
    try {
      const payload = JSON.parse(rawBody);
      if (!Array.isArray(payload.actions)) return null;

      let changed = false;
      payload.actions = payload.actions.map((act) => {
        const next = rewriteAction(act);
        if (next !== act) changed = true;
        return next;
      });
      if (!changed) return null;

      if (payload.context && payload.context.client && payload.context.client.hl !== TARGET_LANG) {
        payload.context.client.hl = TARGET_LANG;
      }
      return JSON.stringify(payload);
    } catch (err) {
      if (DEBUG) console.warn('[YT-Force-zhCN] rewritePayloadText failed:', err);
      return null;
    }
  }

  /* ---------- 拦截 fetch ---------- */
  const origFetch = win.fetch;
  if (typeof origFetch === 'function') {
    win.fetch = async function patchedFetch(input, init) {
      const receiver = this || win;
      const url =
        typeof input === 'string'
          ? input
          : input && typeof input.href === 'string'
            ? input.href
            : (input && typeof input.url === 'string' && input.url) || '';

      if (!url.includes(API_PATH)) {
        return origFetch.call(receiver, input, init);
      }

      try {
        if (init && init.body != null) {
          if (typeof init.body === 'string') {
            const newText = rewritePayloadText(init.body);
            if (newText !== null) {
              return origFetch.call(receiver, input, { ...init, body: newText });
            }
          } else {
            const origMime = typeof init.body.type === 'string' ? init.body.type : '';
            const bytes = await bodyToBytes(init.body);
            if (bytes) {
              const gzipped = isGzipBytes(bytes);
              const rawText = gzipped ? await gunzipToText(bytes) : decoder.decode(bytes);
              const newText = rewritePayloadText(rawText);
              if (newText !== null) {
                const rawOut = gzipped ? await gzipText(newText) : encoder.encode(newText);
                const outBody = origMime ? new win.Blob([rawOut], { type: origMime }) : rawOut;
                return origFetch.call(receiver, input, { ...init, body: outBody });
              }
            }
          }
        } else if (input && typeof input.clone === 'function') {
          const bytes = new Uint8Array(await input.clone().arrayBuffer());
          const gzipped = isGzipBytes(bytes);
          const rawText = gzipped ? await gunzipToText(bytes) : decoder.decode(bytes);
          const newText = rewritePayloadText(rawText);
          if (newText !== null) {
            const outBody = gzipped ? await gzipText(newText) : newText;
            return origFetch.call(receiver, new win.Request(input, { ...(init || {}), body: outBody }));
          }
        }
      } catch (err) {
        if (DEBUG) console.warn('[YT-Force-zhCN] patchedFetch failed:', err);
      }

      return origFetch.call(receiver, input, init);
    };
  }

  /* ---------- 拦截 XMLHttpRequest ---------- */
  const XHR = win.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;
    const xhrMeta = new WeakMap();

    XHR.prototype.open = function patchedOpen(method, url, async = true) {
      try {
        const urlStr =
          typeof url === 'string'
            ? url
            : url && typeof url.href === 'string'
              ? url.href
              : String(url || '');
        xhrMeta.set(this, { url: urlStr, async: async !== false });
      } catch {
        // 忽略非标准参数
      }
      return origOpen.apply(this, arguments);
    };

    XHR.prototype.send = function patchedSend(body) {
      try {
        const meta = xhrMeta.get(this);
        if (meta && meta.url.includes(API_PATH) && body != null) {
          if (typeof body === 'string') {
            const newBody = rewritePayloadText(body);
            if (newBody !== null) {
              return origSend.call(this, newBody);
            }
          } else if (body instanceof win.ArrayBuffer || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
            const bytes = ArrayBuffer.isView(body)
              ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
              : new Uint8Array(body);
            if (!isGzipBytes(bytes)) {
              const newText = rewritePayloadText(decoder.decode(bytes));
              if (newText !== null) {
                return origSend.call(this, encoder.encode(newText));
              }
            } else if (meta.async) {
              // 同步拷贝缓冲区，避免调用方在 send() 返回后立即复用/覆盖原数组导致 gzip 流损坏
              const gzippedCopy = bytes.slice();
              gunzipToText(gzippedCopy)
                .then((rawText) => {
                  const newText = rewritePayloadText(rawText);
                  return newText !== null ? gzipText(newText) : gzippedCopy;
                })
                .catch(() => gzippedCopy)
                .then((outBody) => {
                  if (typeof this.readyState !== 'number' || this.readyState === 1) {
                    origSend.call(this, outBody);
                  }
                });
              return;
            }
          } else if (meta.async && typeof body.arrayBuffer === 'function') {
            const origMime = typeof body.type === 'string' ? body.type : '';
            body
              .arrayBuffer()
              .then(async (buf) => {
                const bytes = new Uint8Array(buf);
                const gzipped = isGzipBytes(bytes);
                const rawText = gzipped ? await gunzipToText(bytes) : decoder.decode(bytes);
                const newText = rewritePayloadText(rawText);
                if (newText === null) return body;
                const rawOut = gzipped ? await gzipText(newText) : encoder.encode(newText);
                return origMime ? new win.Blob([rawOut], { type: origMime }) : rawOut;
              })
              .catch(() => body)
              .then((outBody) => {
                if (typeof this.readyState !== 'number' || this.readyState === 1) {
                  origSend.call(this, outBody);
                }
              });
            return;
          }
        }
      } catch (err) {
        if (DEBUG) console.warn('[YT-Force-zhCN] patchedSend failed:', err);
      }
      return origSend.apply(this, arguments);
    };
  }

  /* ---------- 样式注入（仅用于本地繁转简按钮与隐藏冗余原生按钮，跟随深浅主题） ---------- */
  function injectStyles() {
    if (document.getElementById('yt-zhcn-local-t2s-style')) return;
    const style = document.createElement('style');
    style.id = 'yt-zhcn-local-t2s-style';
    style.textContent = `
      .${HIDDEN_NATIVE_CLASS} {
        display: none !important;
      }
      .${T2S_BTN_CLASS} {
        display: inline-block;
        width: fit-content;
        margin: 4px 0 2px;
        padding: 0;
        border: 0;
        background: transparent;
        color: var(--yt-sys-color-baseline--text-secondary, var(--yt-spec-text-secondary, #606060));
        font-family: inherit;
        font-size: 12px;
        line-height: 18px;
        font-weight: 500;
        cursor: pointer;
        user-select: none;
        text-align: left;
      }
      .${T2S_BTN_CLASS}:hover,
      .${T2S_BTN_CLASS}:focus-visible {
        color: var(--yt-sys-color-baseline--text-primary, var(--yt-spec-text-primary, #0f0f0f));
        text-decoration: underline;
      }
      html[dark] .${T2S_BTN_CLASS} {
        color: var(--yt-sys-color-baseline--text-secondary, var(--yt-spec-text-secondary, #aaa));
      }
      html[dark] .${T2S_BTN_CLASS}:hover,
      html[dark] .${T2S_BTN_CLASS}:focus-visible {
        color: var(--yt-sys-color-baseline--text-primary, var(--yt-spec-text-primary, #f1f1f1));
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ---------- 修正原生按钮文案 + 隐藏简体冗余按钮 + 为繁体评论补充本地按钮 ---------- */
  function replaceLabel(str) {
    if (!str) return str;
    let out = str;
    for (const { re, to } of LABEL_RULES) {
      out = out.replace(re, to);
    }
    return out;
  }

  function fixAriaLabel(el) {
    const aria = el.getAttribute('aria-label');
    if (!aria) return;
    const nextAria = replaceLabel(aria);
    if (nextAria !== aria) el.setAttribute('aria-label', nextAria);
  }

  function fixButton(el) {
    if (!el || el.nodeType !== 1) return;
    fixAriaLabel(el);
    const labeled = el.querySelectorAll('[aria-label]');
    for (const node of labeled) fixAriaLabel(node);

    const text = el.textContent;
    if (!text || replaceLabel(text) === text) return;

    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
      const nextVal = replaceLabel(textNode.nodeValue);
      if (nextVal !== textNode.nodeValue) {
        textNode.nodeValue = nextVal;
      }
    }
  }

  const commentStates = new WeakMap();
  const pendingNodes = new Set();
  let activeObserver = null;
  let flushRafId = 0;
  let flushPending = null;

  function enqueueMutations(mutations) {
    if (!mutations || mutations.length === 0) return;
    for (const m of mutations) {
      if (m.type === 'characterData') {
        if (m.target && m.target.nodeType === 3 && !isInIgnoredZone(m.target)) {
          pendingNodes.add(m.target);
        }
      } else if (m.type === 'childList') {
        if (m.target && isInIgnoredZone(m.target)) continue;
        for (const n of m.addedNodes) {
          if ((n.nodeType === 1 || n.nodeType === 3) && !isInIgnoredZone(n)) {
            pendingNodes.add(n);
          }
        }
      }
    }
    if (pendingNodes.size > 0 && !flushRafId && flushPending) {
      flushRafId = requestAnimationFrame(flushPending);
    }
  }

  // 先保留微任务尚未派发的外部变更，再同步 takeRecords() 丢弃脚本自身变更，避免丢记录或自激重扫
  function ignoreSelfMutations(fn) {
    if (activeObserver) {
      enqueueMutations(activeObserver.takeRecords());
    }
    try {
      return fn();
    } finally {
      if (activeObserver) activeObserver.takeRecords();
    }
  }

  function isElementVisible(el) {
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility();
    }
    if (el.offsetParent !== null) return true;
    if (typeof win.getComputedStyle === 'function') {
      const style = win.getComputedStyle(el);
      return style.position === 'fixed' && style.display !== 'none';
    }
    return false;
  }

  function findNativeTranslateBtn(commentEl) {
    const btns = commentEl.querySelectorAll(NATIVE_TRANSLATE_SEL);
    for (const el of btns) {
      if (el.querySelector(NATIVE_TRANSLATE_SEL)) continue;
      const text = el.textContent || '';
      if (!NATIVE_TRANSLATE_TEXT_RE.test(text)) continue;
      if (el.hidden || (el.closest && el.closest('[hidden]'))) continue;

      if (el.classList && el.classList.contains(HIDDEN_NATIVE_CLASS)) {
        // 不反复拆卸自身隐藏类以免触发强制同步样式重算，改由内联样式与父容器可见性校验原生显示状态
        const selfHiddenInline = Boolean(el.style && el.style.display === 'none');
        const parentVisible = !el.parentElement || isElementVisible(el.parentElement);
        if (!selfHiddenInline && parentVisible) {
          return el;
        }
        el.classList.remove(HIDDEN_NATIVE_CLASS);
        continue;
      }

      if (isElementVisible(el)) return el;
    }
    return null;
  }

  function removeLocalBtn(commentEl) {
    const oldBtn = commentEl.querySelector(`.${T2S_BTN_CLASS}`);
    if (oldBtn) oldBtn.remove();
  }

  function toggleLocalT2S(commentEl, contentEl, btn) {
    const state = commentStates.get(commentEl);
    if (!state || !convertConverter) return;

    ignoreSelfMutations(() => {
      if (!state.converted) {
        const pairs = [];
        const walker = document.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT);
        let textNode;
        while ((textNode = walker.nextNode())) {
          const orig = textNode.nodeValue;
          if (!orig || !CJK_RE.test(orig)) continue;
          const next = convertConverter(orig);
          if (next !== orig) {
            pairs.push({ node: textNode, orig });
            textNode.nodeValue = next;
          }
        }
        state.pairs = pairs;
        state.converted = true;
        state.convertedSig = contentEl.textContent || '';
        btn.textContent = '查看原文（本地繁转简）';
      } else {
        for (const { node, orig } of state.pairs) {
          if (node.isConnected) node.nodeValue = orig;
        }
        state.pairs = [];
        state.converted = false;
        state.convertedSig = '';
        btn.textContent = '转为简体中文';
      }
    });
  }

  function processComment(commentEl) {
    if (!commentEl || commentEl.nodeType !== 1) return;

    const contentEl = commentEl.querySelector(CONTENT_TEXT_SEL);
    if (!contentEl) return;

    const curText = contentEl.textContent || '';
    const nativeBtn = findNativeTranslateBtn(commentEl);

    if (nativeBtn) {
      removeLocalBtn(commentEl);
      fixButton(nativeBtn);

      const btnText = nativeBtn.textContent || '';
      const openccReady = ensureOpenCC();
      const prev = commentStates.get(commentEl);
      if (
        prev &&
        prev.mode === 'native' &&
        prev.sourceSig === curText &&
        prev.btnSig === btnText &&
        prev.openccReady === openccReady
      ) {
        return;
      }

      const isUntranslated = UNTRANSLATED_BTN_RE.test(btnText) && !TRANSLATED_BTN_RE.test(btnText);
      if (isUntranslated && openccReady) {
        const hasTrad = detectConverter(curText) !== curText;
        nativeBtn.classList.toggle(HIDDEN_NATIVE_CLASS, isPureSimplifiedChinese(curText, hasTrad));
      } else {
        nativeBtn.classList.remove(HIDDEN_NATIVE_CLASS);
      }

      commentStates.set(commentEl, {
        mode: 'native',
        sourceSig: curText,
        btnSig: btnText,
        openccReady,
        converted: false,
        convertedSig: '',
        pairs: [],
      });
      return;
    }

    // SPA 复用 DOM 且当前无有效原生翻译按钮时，清理遗留的隐藏标记
    const staleHidden = commentEl.querySelectorAll(`.${HIDDEN_NATIVE_CLASS}`);
    for (const el of staleHidden) {
      el.classList.remove(HIDDEN_NATIVE_CLASS);
    }

    const prevState = commentStates.get(commentEl);

    // 处于本地已转换状态且内容未被 SPA 复用覆盖时保持现状
    if (prevState && prevState.mode === 'local' && prevState.converted && prevState.convertedSig === curText) {
      return;
    }

    // 同一条评论未变化时不重复检测
    if (prevState && prevState.mode === 'local' && !prevState.converted && prevState.sourceSig === curText) {
      return;
    }

    removeLocalBtn(commentEl);

    const cleaned = cleanCommentText(curText);
    const cjkCount = (cleaned.match(CJK_GLOBAL_RE) || []).length;
    if (!cjkCount || hasForeignKanaOrHangul(cleaned, cjkCount)) {
      commentStates.set(commentEl, {
        mode: 'local',
        sourceSig: curText,
        btnSig: '',
        openccReady: true,
        converted: false,
        convertedSig: '',
        pairs: [],
      });
      return;
    }

    if (!ensureOpenCC()) return;

    if (detectConverter(curText) === curText) {
      commentStates.set(commentEl, {
        mode: 'local',
        sourceSig: curText,
        btnSig: '',
        openccReady: true,
        converted: false,
        convertedSig: '',
        pairs: [],
      });
      return;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = T2S_BTN_CLASS;
    btn.textContent = '转为简体中文';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleLocalT2S(commentEl, contentEl, btn);
    });

    const anchor = commentEl.querySelector(ACTION_BAR_SEL);
    if (anchor && anchor.parentElement) {
      anchor.parentElement.insertBefore(btn, anchor);
    } else if (contentEl.parentElement) {
      contentEl.parentElement.appendChild(btn);
    }

    commentStates.set(commentEl, {
      mode: 'local',
      sourceSig: curText,
      btnSig: '',
      openccReady: true,
      converted: false,
      convertedSig: '',
      pairs: [],
    });
  }

  function isInIgnoredZone(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    return Boolean(el && el.closest && el.closest(IGNORED_ZONE_SEL));
  }

  function collectTargets(nodes, buttons, comments) {
    for (const node of nodes) {
      if (!node || isInIgnoredZone(node)) continue;
      if (node.nodeType === 3) {
        const parent = node.parentElement;
        if (!parent) continue;
        const btn = parent.closest && parent.closest(BTN_SEL);
        if (btn) buttons.add(btn);
        const comment = parent.closest && parent.closest(COMMENT_SEL);
        if (comment) comments.add(comment);
        continue;
      }
      if (node.nodeType !== 1) continue;

      const ancestorBtn = node.closest && node.closest(BTN_SEL);
      if (ancestorBtn) buttons.add(ancestorBtn);
      for (const btn of node.querySelectorAll(BTN_SEL)) buttons.add(btn);

      const ancestorComment = node.closest && node.closest(COMMENT_SEL);
      if (ancestorComment) comments.add(ancestorComment);
      for (const comment of node.querySelectorAll(COMMENT_SEL)) comments.add(comment);
    }
  }

  function runScan(nodes) {
    const buttons = new Set();
    const comments = new Set();
    collectTargets(nodes, buttons, comments);
    if (buttons.size === 0 && comments.size === 0) return;

    ignoreSelfMutations(() => {
      for (const btn of buttons) fixButton(btn);
      for (const comment of comments) processComment(comment);
    });
  }

  function startObserver() {
    const root = document.body || document.documentElement;
    if (!root) return;

    injectStyles();

    flushPending = function flush() {
      flushRafId = 0;
      const batch = [];
      for (const node of pendingNodes) {
        if (node.isConnected) batch.push(node);
      }
      pendingNodes.clear();
      if (batch.length > 0) runScan(batch);
    };

    activeObserver = new MutationObserver(enqueueMutations);
    activeObserver.observe(root, { childList: true, subtree: true, characterData: true });
    runScan([root]);
  }

  win.__ytForceZhCNStatus = () => ({
    version: VERSION,
    openccLoaded: ensureOpenCC(),
    nativeBtns: document.querySelectorAll(NATIVE_TRANSLATE_SEL).length,
    hiddenNativeBtns: document.querySelectorAll(`.${HIDDEN_NATIVE_CLASS}`).length,
    localT2SBtns: document.querySelectorAll(`.${T2S_BTN_CLASS}`).length,
  });

  if (typeof globalThis.__ytForceZhCNTestHook === 'function') {
    globalThis.__ytForceZhCNTestHook({
      LABEL_RULES,
      cleanCommentText,
      readVarint,
      parseFields,
      encodeFields,
      rewriteAction,
      rewritePayloadText,
      isGzipBytes,
      gunzipToText,
      gzipText,
      replaceLabel,
      isPureSimplifiedChinese,
      ensureOpenCC,
      findNativeTranslateBtn,
      processComment,
      startObserver,
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } else {
    startObserver();
  }
})();

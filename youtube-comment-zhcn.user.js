// ==UserScript==
// @name         YouTube 评论原生翻译强制简体中文
// @namespace    local.yt.force.zhcn
// @version      1.4.0
// @description  拦截 YouTube 评论原生翻译请求（支持 gzip）强制改写为 zh-CN；自动隐藏简体评论上的多余翻译按钮，并为繁体评论补充本地 OpenCC 繁转简按钮
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @require      https://cdn.jsdelivr.net/npm/opencc-js@1/dist/umd/t2cn.js
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  if (win.__ytForceZhCNInstalled) return;
  win.__ytForceZhCNInstalled = true;

  const VERSION = '1.4.0';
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

  const CJK_RE = /[\u4e00-\u9fff]/;
  const CJK_GLOBAL_RE = /[\u4e00-\u9fff]/g;
  const KANA_OR_HANGUL_RE = /[\u3040-\u30ff\uac00-\ud7af]/;
  const OTHER_LETTER_GLOBAL_RE = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0600-\u06FF\u0E00-\u0E7F]/g;

  const NATIVE_TRANSLATE_TEXT_RE = /翻[译譯]成|查看原文|檢視原文|Translate to|See original/i;
  const UNTRANSLATED_BTN_RE = /翻[译譯]成|Translate to/i;
  const TRANSLATED_BTN_RE = /查看原文|檢視原文|See original/i;

  const LABEL_RULES = [
    {
      re: /翻[译譯]成(?:中文[（(][^）)]*(?:台湾|台灣|香港|澳门|澳門|繁体|繁體)[^）)]*[）)]|(?:繁体|繁體)中文)/g,
      to: '翻译成中文（简体）',
    },
    {
      re: /Translate to Chinese \((?:Traditional|Taiwan|Hong Kong|Macao|Macau)\)/gi,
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

  function isPureSimplifiedChinese(text, hasTraditional) {
    if (!text || hasTraditional) return false;
    const cleaned = text
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/@[\w.-]+/g, ' ')
      .replace(/#[A-Za-z0-9_-]+/g, ' ');

    if (!CJK_RE.test(cleaned) || KANA_OR_HANGUL_RE.test(cleaned)) return false;

    const cjkCount = (cleaned.match(CJK_GLOBAL_RE) || []).length;
    const otherLetters = (cleaned.match(OTHER_LETTER_GLOBAL_RE) || []).length;
    return otherLetters === 0 || (cjkCount >= 4 && otherLetters <= 4);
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
    let val = 0;
    let mult = 1;
    let i = offset;
    while (i < buf.length) {
      const b = buf[i++];
      if (mult < 0x1000000000000) {
        val += (b & 0x7f) * mult;
        mult *= 128;
      }
      if ((b & 0x80) === 0) return { val, next: i };
      if (i - offset > 10) return null;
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
      if (!tagRes) return null;
      i = tagRes.next;
      const tag = tagRes.val;
      const fieldNum = Math.floor(tag / 8);
      const wireType = tag & 7;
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
        if (!lenRes) return null;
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
            const bytes = await bodyToBytes(init.body);
            if (bytes) {
              const gzipped = isGzipBytes(bytes);
              const rawText = gzipped ? await gunzipToText(bytes) : decoder.decode(bytes);
              const newText = rewritePayloadText(rawText);
              if (newText !== null) {
                const outBody = gzipped ? await gzipText(newText) : encoder.encode(newText);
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
    const xhrUrls = new WeakMap();

    XHR.prototype.open = function patchedOpen(method, url) {
      try {
        const urlStr =
          typeof url === 'string'
            ? url
            : url && typeof url.href === 'string'
              ? url.href
              : String(url || '');
        xhrUrls.set(this, urlStr);
      } catch {
        // 忽略非标准参数
      }
      return origOpen.apply(this, arguments);
    };

    XHR.prototype.send = function patchedSend(body) {
      try {
        const urlStr = xhrUrls.get(this) || '';
        if (urlStr.includes(API_PATH) && typeof body === 'string') {
          const newBody = rewritePayloadText(body);
          if (newBody !== null) {
            return origSend.call(this, newBody);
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
        color: var(--yt-spec-text-secondary, #606060);
        font: 500 1.2rem/1.8rem inherit;
        font-family: inherit;
        cursor: pointer;
        user-select: none;
        text-align: left;
      }
      .${T2S_BTN_CLASS}:hover {
        color: var(--yt-spec-text-primary, #0f0f0f);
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
  let isMutatingLocally = false;

  function findNativeTranslateBtn(commentEl) {
    const btns = commentEl.querySelectorAll(NATIVE_TRANSLATE_SEL);
    for (const el of btns) {
      const text = el.textContent || '';
      if (!NATIVE_TRANSLATE_TEXT_RE.test(text)) continue;

      if (el.classList && el.classList.contains(HIDDEN_NATIVE_CLASS)) {
        return el;
      }
      if (el.hidden) continue;

      const isVisible =
        el.offsetParent !== null ||
        (typeof win.getComputedStyle === 'function' && win.getComputedStyle(el).display !== 'none');
      if (isVisible) return el;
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

    isMutatingLocally = true;
    try {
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
    } finally {
      isMutatingLocally = false;
    }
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
      const isUntranslated = UNTRANSLATED_BTN_RE.test(btnText) && !TRANSLATED_BTN_RE.test(btnText);
      if (isUntranslated && ensureOpenCC()) {
        const hasTrad = detectConverter(curText) !== curText;
        nativeBtn.classList.toggle(HIDDEN_NATIVE_CLASS, isPureSimplifiedChinese(curText, hasTrad));
      } else {
        nativeBtn.classList.remove(HIDDEN_NATIVE_CLASS);
      }

      commentStates.delete(commentEl);
      return;
    }

    // SPA 复用 DOM 时清理遗留的隐藏标记
    const staleHidden = commentEl.querySelectorAll(`.${HIDDEN_NATIVE_CLASS}`);
    for (const el of staleHidden) {
      if (!UNTRANSLATED_BTN_RE.test(el.textContent || '')) {
        el.classList.remove(HIDDEN_NATIVE_CLASS);
      }
    }

    const prevState = commentStates.get(commentEl);

    // 处于本地已转换状态且内容未被 SPA 复用覆盖时保持现状
    if (prevState && prevState.converted && prevState.convertedSig === curText) {
      return;
    }

    // 同一条评论未变化时不重复检测
    if (prevState && !prevState.converted && prevState.sourceSig === curText) {
      return;
    }

    removeLocalBtn(commentEl);

    if (!curText || !CJK_RE.test(curText) || KANA_OR_HANGUL_RE.test(curText)) {
      commentStates.set(commentEl, { sourceSig: curText, converted: false, convertedSig: '', pairs: [] });
      return;
    }

    if (!ensureOpenCC()) return;

    if (detectConverter(curText) === curText) {
      commentStates.set(commentEl, { sourceSig: curText, converted: false, convertedSig: '', pairs: [] });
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

    commentStates.set(commentEl, { sourceSig: curText, converted: false, convertedSig: '', pairs: [] });
  }

  function scanNode(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      const btn = node.parentElement && node.parentElement.closest(BTN_SEL);
      if (btn) {
        const nextVal = replaceLabel(node.nodeValue);
        if (nextVal !== node.nodeValue) node.nodeValue = nextVal;
      }
      const comment = node.parentElement && node.parentElement.closest(COMMENT_SEL);
      if (comment) processComment(comment);
      return;
    }
    if (node.nodeType !== 1) return;

    const ancestorBtn = node.closest && node.closest(BTN_SEL);
    if (ancestorBtn) fixButton(ancestorBtn);

    const buttons = node.querySelectorAll(BTN_SEL);
    for (const btn of buttons) fixButton(btn);

    const ancestorComment = node.closest && node.closest(COMMENT_SEL);
    if (ancestorComment) processComment(ancestorComment);

    const comments = node.querySelectorAll(COMMENT_SEL);
    for (const comment of comments) processComment(comment);
  }

  function startObserver() {
    const root = document.body || document.documentElement;
    if (!root) return;

    injectStyles();

    const pending = new Set();
    let rafId = 0;

    function flush() {
      rafId = 0;
      const batch = Array.from(pending);
      pending.clear();
      for (const node of batch) {
        if (node.isConnected) scanNode(node);
      }
    }

    const observer = new MutationObserver((mutations) => {
      if (isMutatingLocally) return;
      for (const m of mutations) {
        if (m.type === 'characterData') {
          if (m.target && m.target.nodeType === 3) pending.add(m.target);
        } else if (m.type === 'childList') {
          for (const n of m.addedNodes) {
            if (n.nodeType === 1 || n.nodeType === 3) pending.add(n);
          }
        }
      }
      if (pending.size > 0 && !rafId) {
        rafId = requestAnimationFrame(flush);
      }
    });

    observer.observe(root, { childList: true, subtree: true, characterData: true });
    scanNode(root);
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
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } else {
    startObserver();
  }
})();

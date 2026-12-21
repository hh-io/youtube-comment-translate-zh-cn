import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, '..', 'youtube-comment-zhcn.user.js');
const SCRIPT_SOURCE = fs.readFileSync(SCRIPT_PATH, 'utf8');

const TRAD_TO_SIMP_MAP = new Map([
  ['這', '这'],
  ['個', '个'],
  ['頻', '频'],
  ['寶', '宝'],
  ['藏', '藏'],
  ['種', '种'],
  ['品', '品'],
  ['質', '质'],
  ['內', '内'],
  ['容', '容'],
  ['還', '还'],
  ['麼', '么'],
  ['軟', '软'],
  ['體', '体'],
  ['網', '网'],
  ['路', '路'],
  ['繁', '繁'],
  ['譯', '译'],
  ['視', '视'],
  ['說', '说'],
]);

function createMockOpenCC() {
  return {
    Converter({ from }) {
      return (input) => {
        let out = '';
        for (const ch of input) {
          out += TRAD_TO_SIMP_MAP.get(ch) ?? ch;
        }
        if (from === 'twp') {
          out = out.replaceAll('软体', '软件').replaceAll('网路', '网络');
        }
        return out;
      };
    },
  };
}

class MockClassList {
  constructor() {
    this._set = new Set();
  }
  add(...names) {
    for (const n of names) this._set.add(n);
  }
  remove(...names) {
    for (const n of names) this._set.delete(n);
  }
  contains(name) {
    return this._set.has(name);
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this._set.has(name)) {
        this._set.delete(name);
        return false;
      }
      this._set.add(name);
      return true;
    }
    if (force) {
      this._set.add(name);
      return true;
    }
    this._set.delete(name);
    return false;
  }
}

function matchesSimpleSelector(el, selector) {
  return selector
    .split(',')
    .map((s) => s.trim())
    .some((part) => {
      if (!part) return false;
      if (part.startsWith('#')) return el.id === part.slice(1);
      if (part.startsWith('.')) return el.classList.contains(part.slice(1));
      if (part === '[aria-label]') return el.getAttribute('aria-label') !== null;
      const tokens = part.split(/\s+/);
      if (tokens.length === 1) return el.tagName.toLowerCase() === part.toLowerCase();
      // Support simple descendant selector like "ytd-comment-view-model tp-yt-paper-button"
      const last = tokens[tokens.length - 1];
      if (!matchesSimpleSelector(el, last)) return false;
      let cur = el.parentElement;
      for (let idx = tokens.length - 2; idx >= 0; idx--) {
        while (cur && !matchesSimpleSelector(cur, tokens[idx])) {
          cur = cur.parentElement;
        }
        if (!cur) return false;
        cur = cur.parentElement;
      }
      return true;
    });
}

class MockTextNode {
  constructor(value) {
    this.nodeType = 3;
    this.nodeValue = value;
    this.parentElement = null;
    this.isConnected = true;
  }
  get textContent() {
    return this.nodeValue;
  }
  set textContent(v) {
    this.nodeValue = String(v);
  }
}

class MockElement {
  constructor(tagName, { id = '', classes = [], text = '', hidden = false, display = 'block', offsetParent = {} } = {}) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.classList = new MockClassList();
    for (const c of classes) this.classList.add(c);
    this.children = [];
    this.parentElement = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.hidden = hidden;
    this._display = display;
    this.offsetParent = offsetParent;
    this.isConnected = true;
    if (text) this.appendChild(new MockTextNode(text));
  }
  get className() {
    return Array.from(this.classList._set).join(' ');
  }
  set className(v) {
    this.classList._set.clear();
    for (const part of String(v || '').split(/\s+/)) {
      if (part) this.classList._set.add(part);
    }
  }
  get textContent() {
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [];
    if (v !== '') this.appendChild(new MockTextNode(String(v)));
  }
  appendChild(child) {
    if (child.parentElement) {
      const idx = child.parentElement.children.indexOf(child);
      if (idx >= 0) child.parentElement.children.splice(idx, 1);
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  insertBefore(newNode, refNode) {
    const idx = this.children.indexOf(refNode);
    if (idx < 0) return this.appendChild(newNode);
    newNode.parentElement = this;
    this.children.splice(idx, 0, newNode);
    return newNode;
  }
  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  click() {
    for (const fn of this.listeners.get('click') || []) {
      fn({ stopPropagation() {} });
    }
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSimpleSelector(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.nodeType === 1) {
          if (matchesSimpleSelector(child, selector)) out.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function createTestEnv({ withOpenCC = true } = {}) {
  const fetchCalls = [];
  const xhrCalls = [];

  class MockXMLHttpRequest {
    open(method, url) {
      this._method = method;
      this._url = url;
    }
    send(body) {
      xhrCalls.push({ method: this._method, url: this._url, body });
    }
  }

  const head = new MockElement('head');
  const body = new MockElement('body');
  const docEl = new MockElement('html');
  docEl.appendChild(head);
  docEl.appendChild(body);

  const mockDocument = {
    readyState: 'loading',
    head,
    body,
    documentElement: docEl,
    createElement(tag) {
      return new MockElement(tag);
    },
    getElementById(id) {
      return docEl.querySelector(`#${id}`);
    },
    querySelectorAll(sel) {
      return docEl.querySelectorAll(sel);
    },
    addEventListener() {},
    createTreeWalker(root, filter) {
      const nodes = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (filter === 4 && c.nodeType === 3) nodes.push(c);
          if (c.nodeType === 1) walk(c);
        }
      };
      walk(root);
      let idx = -1;
      return {
        nextNode() {
          idx += 1;
          return nodes[idx] ?? null;
        },
      };
    },
  };

  let captured = null;
  const mockFetch = async function (input, init) {
    fetchCalls.push({ input, init });
    return new Response('ok');
  };

  const sandbox = {
    console,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    Blob,
    Response,
    Request,
    URL,
    Headers,
    CompressionStream,
    DecompressionStream,
    WeakMap,
    Set,
    Map,
    atob,
    btoa,
    NodeFilter: { SHOW_TEXT: 4 },
    XMLHttpRequest: MockXMLHttpRequest,
    fetch: mockFetch,
    document: mockDocument,
    getComputedStyle(el) {
      return { display: el._display ?? 'block' };
    },
    requestAnimationFrame(cb) {
      return setTimeout(cb, 0);
    },
    MutationObserver: class {
      observe() {}
    },
    __ytForceZhCNTestHook(api) {
      captured = api;
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  if (withOpenCC) {
    sandbox.OpenCC = createMockOpenCC();
  }

  vm.createContext(sandbox);
  vm.runInContext(SCRIPT_SOURCE, sandbox, { filename: SCRIPT_PATH });

  return { sandbox, api: captured, fetchCalls, xhrCalls, mockDocument };
}

function encodeVarint(n) {
  const out = [];
  let x = n >>> 0;
  while (x >= 0x80) {
    out.push((x & 0x7f) | 0x80);
    x >>>= 7;
  }
  out.push(x);
  return new Uint8Array(out);
}

function fieldVarint(fieldNum, value) {
  const tag = encodeVarint((fieldNum << 3) | 0);
  const val = encodeVarint(value);
  return Buffer.concat([tag, val]);
}

function fieldBytes(fieldNum, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const tag = encodeVarint((fieldNum << 3) | 2);
  const len = encodeVarint(buf.length);
  return Buffer.concat([tag, len, buf]);
}

function fieldFixed32(fieldNum, value) {
  const tag = encodeVarint((fieldNum << 3) | 5);
  const val = Buffer.alloc(4);
  val.writeUInt32LE(value, 0);
  return Buffer.concat([tag, val]);
}

function fieldFixed64(fieldNum, value) {
  const tag = encodeVarint((fieldNum << 3) | 1);
  const val = Buffer.alloc(8);
  val.writeBigUInt64LE(value, 0);
  return Buffer.concat([tag, val]);
}

function buildActionToken({ actionType = 22, lang = 'zh-TW', format = 'url-safe-no-pad', pctEncode = false, extraText = 'Hello world!+/' } = {}) {
  const inner = Buffer.concat([
    fieldBytes(2, 'UgwTestCommentId'),
    fieldBytes(3, fieldBytes(1, extraText)),
    fieldBytes(4, lang),
    fieldVarint(9, 1),
  ]);
  const outer = Buffer.concat([
    fieldVarint(1, actionType),
    fieldFixed32(5, 0x12345678),
    fieldFixed64(6, 0x0102030405060708n),
    fieldBytes(31, inner),
  ]);

  let b64 = outer.toString('base64');
  if (format === 'url-safe-no-pad') {
    b64 = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } else if (format === 'url-safe-pad') {
    b64 = b64.replace(/\+/g, '-').replace(/\//g, '_');
  } else if (format === 'std') {
    // keep standard + / =
  }
  return pctEncode ? encodeURIComponent(b64) : b64;
}

function decodeActionLang(token, parseFields) {
  const raw = token.includes('%') ? decodeURIComponent(token) : token;
  let b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bytes = new Uint8Array(Buffer.from(b64, 'base64'));
  const outer = parseFields(bytes);
  assert.ok(outer, 'outer protobuf should parse');
  const f31 = outer.find((f) => f.fieldNum === 31 && f.wireType === 2);
  assert.ok(f31, 'field 31 should exist');
  const inner = parseFields(f31.data);
  assert.ok(inner, 'inner protobuf should parse');
  const f4 = inner.find((f) => f.fieldNum === 4 && f.wireType === 2);
  assert.ok(f4, 'field 4 should exist');
  return new TextDecoder().decode(f4.data);
}

test('protobuf parseFields/encodeFields round-trips losslessly with all wire types', () => {
  const { api } = createTestEnv();
  const original = Buffer.concat([
    fieldVarint(1, 22),
    fieldFixed32(5, 0xdeadbeef),
    fieldFixed64(6, 0x1122334455667788n),
    fieldBytes(31, fieldBytes(4, 'zh-TW')),
  ]);
  const parsed = api.parseFields(new Uint8Array(original));
  assert.equal(parsed.length, 4);
  const encoded = api.encodeFields(parsed);
  assert.deepEqual(Buffer.from(encoded), original);
});

test('rewriteAction handles url-safe with/without padding, standard base64, and fallbacks', () => {
  const { api } = createTestEnv();

  // URL-safe base64 with percent-encoded `=` padding (`%3D`)
  const tokPadPct = buildActionToken({ lang: 'zh-TW', format: 'url-safe-pad', pctEncode: true });
  const rewrittenPadPct = api.rewriteAction(tokPadPct);
  assert.notEqual(rewrittenPadPct, tokPadPct);
  assert.ok(rewrittenPadPct.includes('%'), 'should preserve percent encoding');
  assert.ok(!decodeURIComponent(rewrittenPadPct).includes('+'), 'must stay URL-safe');
  assert.ok(!decodeURIComponent(rewrittenPadPct).includes('/'), 'must stay URL-safe');
  assert.equal(decodeURIComponent(rewrittenPadPct).endsWith('='), decodeURIComponent(tokPadPct).endsWith('='));
  assert.equal(decodeActionLang(rewrittenPadPct, api.parseFields), 'zh-CN');

  // URL-safe base64 without padding
  const tokNoPad = buildActionToken({ lang: 'zh-Hant', format: 'url-safe-no-pad' });
  const rewrittenNoPad = api.rewriteAction(tokNoPad);
  assert.ok(!rewrittenNoPad.includes('='));
  assert.ok(!rewrittenNoPad.includes('+') && !rewrittenNoPad.includes('/'));
  assert.equal(decodeActionLang(rewrittenNoPad, api.parseFields), 'zh-CN');

  // Standard base64
  const tokStd = buildActionToken({ lang: 'zh-HK', format: 'std', extraText: 'abc???>>>~~~' });
  const rewrittenStd = api.rewriteAction(tokStd);
  assert.equal(decodeActionLang(rewrittenStd, api.parseFields), 'zh-CN');

  // Already zh-CN -> unchanged
  const tokCn = buildActionToken({ lang: 'zh-CN' });
  assert.equal(api.rewriteAction(tokCn), tokCn);

  // Non-translate action (field 1 = 5) -> unchanged
  const tokOther = buildActionToken({ actionType: 5, lang: 'zh-TW' });
  assert.equal(api.rewriteAction(tokOther), tokOther);

  // Corrupted input -> safe fallback
  assert.equal(api.rewriteAction('%%%invalid-base64%%%'), '%%%invalid-base64%%%');
  assert.equal(api.rewriteAction(''), '');
  assert.equal(api.rewriteAction(null), null);
});

test('rewritePayloadText rewrites translate action and syncs client.hl only when changed', () => {
  const { api } = createTestEnv();

  const translatePayload = JSON.stringify({
    context: { client: { hl: 'zh-TW', gl: 'TW' } },
    actions: [buildActionToken({ actionType: 22, lang: 'zh-TW' })],
  });
  const rewritten = JSON.parse(api.rewritePayloadText(translatePayload));
  assert.equal(rewritten.context.client.hl, 'zh-CN');
  assert.equal(decodeActionLang(rewritten.actions[0], api.parseFields), 'zh-CN');

  const otherPayload = JSON.stringify({
    context: { client: { hl: 'zh-TW', gl: 'TW' } },
    actions: [buildActionToken({ actionType: 5, lang: 'zh-TW' })],
  });
  assert.equal(api.rewritePayloadText(otherPayload), null);
});

test('patchedFetch intercepts gzip Request, preserves headers, rewrites string init.body, and skips unrelated URLs', async () => {
  const { sandbox, api, fetchCalls } = createTestEnv();

  const payload = JSON.stringify({
    context: { client: { hl: 'zh-TW' } },
    actions: [buildActionToken({ actionType: 22, lang: 'zh-TW' })],
  });
  const gzipped = await api.gzipText(payload);
  assert.equal(api.isGzipBytes(gzipped), true);

  const req = new Request('https://www.youtube.com/youtubei/v1/comment/perform_comment_action?prettyPrint=false', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-encoding': 'gzip',
      authorization: 'SAPISIDHASH test',
    },
    body: gzipped,
  });

  await sandbox.fetch(req);
  assert.equal(fetchCalls.length, 1);
  const forwardedReq = fetchCalls[0].input;
  assert.equal(forwardedReq.headers.get('content-encoding'), 'gzip');
  assert.equal(forwardedReq.headers.get('authorization'), 'SAPISIDHASH test');
  const forwardedBytes = new Uint8Array(await forwardedReq.arrayBuffer());
  assert.equal(api.isGzipBytes(forwardedBytes), true);
  const decodedJson = JSON.parse(await api.gunzipToText(forwardedBytes));
  assert.equal(decodedJson.context.client.hl, 'zh-CN');
  assert.equal(decodeActionLang(decodedJson.actions[0], api.parseFields), 'zh-CN');

  // Plain string init.body
  await sandbox.fetch('https://www.youtube.com/youtubei/v1/comment/perform_comment_action', {
    method: 'POST',
    body: payload,
  });
  const forwardedInit = fetchCalls[1].init;
  const plainJson = JSON.parse(forwardedInit.body);
  assert.equal(plainJson.context.client.hl, 'zh-CN');
  assert.equal(decodeActionLang(plainJson.actions[0], api.parseFields), 'zh-CN');

  // Unrelated URL passes straight through
  await sandbox.fetch('https://www.youtube.com/youtubei/v1/next', { method: 'POST', body: payload });
  assert.equal(fetchCalls[2].init.body, payload);
});

test('XMLHttpRequest intercepts perform_comment_action string body and skips unrelated URLs', () => {
  const { sandbox, api, xhrCalls } = createTestEnv();
  const payload = JSON.stringify({
    context: { client: { hl: 'zh-TW' } },
    actions: [buildActionToken({ actionType: 22, lang: 'zh-TW' })],
  });

  const xhr1 = new sandbox.XMLHttpRequest();
  xhr1.open('POST', 'https://www.youtube.com/youtubei/v1/comment/perform_comment_action');
  xhr1.send(payload);
  const rewritten = JSON.parse(xhrCalls[0].body);
  assert.equal(rewritten.context.client.hl, 'zh-CN');
  assert.equal(decodeActionLang(rewritten.actions[0], api.parseFields), 'zh-CN');

  const xhr2 = new sandbox.XMLHttpRequest();
  xhr2.open('POST', 'https://www.youtube.com/youtubei/v1/browse');
  xhr2.send(payload);
  assert.equal(xhrCalls[1].body, payload);
});

test('replaceLabel normalizes Simplified, Traditional, and English labels idempotently', () => {
  const { api } = createTestEnv();
  assert.equal(api.replaceLabel('翻译成中文（台湾）'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('翻譯成中文（香港）'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('翻譯成繁體中文'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('Translate to Chinese (Traditional)'), 'Translate to Chinese (Simplified)');
  assert.equal(api.replaceLabel('翻译成中文（简体）'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('查看原文（由 Google 翻译）'), '查看原文（由 Google 翻译）');
});

test('isPureSimplifiedChinese distinguishes pure Simplified from mixed, foreign, and Traditional comments', () => {
  const { api } = createTestEnv();
  assert.equal(api.isPureSimplifiedChinese('建议看原文章、朗读版两天前已经发了🎉', false), true);
  assert.equal(api.isPureSimplifiedChinese('@user https://example.com 真的不错！', false), true);
  assert.equal(api.isPureSimplifiedChinese('这个视频真的很好看 #YouTube', false), true);
  assert.equal(api.isPureSimplifiedChinese('这个视频 really awesome!', false), false);
  assert.equal(api.isPureSimplifiedChinese('This looks like an AI movie.', false), false);
  assert.equal(api.isPureSimplifiedChinese('すごく面白い動画でした', false), false);
  assert.equal(api.isPureSimplifiedChinese('정말 재미있어요', false), false);
  assert.equal(api.isPureSimplifiedChinese('這個頻道真的是寶藏', true), false);
});

test('ensureOpenCC retries when OpenCC becomes available later', () => {
  const { sandbox, api } = createTestEnv({ withOpenCC: false });
  assert.equal(api.ensureOpenCC(), false);
  sandbox.OpenCC = createMockOpenCC();
  assert.equal(api.ensureOpenCC(), true);
});

test('processComment hides redundant native button on pure Simplified, keeps See original, and adds local button on Traditional', () => {
  const { api, sandbox } = createTestEnv();

  // Case 1: Pure Simplified Chinese comment with untranslated native button -> hide it
  const simpComment = new MockElement('ytd-comment-view-model');
  const simpContent = new MockElement('div', { id: 'content-text', text: '建议看原文章、朗读版两天前已经发了🎉' });
  const simpBtn = new MockElement('ytd-tri-state-button-view-model', { text: '翻译成中文（台湾）' });
  simpComment.appendChild(simpContent);
  simpComment.appendChild(simpBtn);
  api.processComment(simpComment);
  assert.equal(simpBtn.textContent, '翻译成中文（简体）');
  assert.equal(simpBtn.classList.contains('yt-zhcn-hidden-native-btn'), true);

  // When button switches to "查看原文", it must be shown again
  simpBtn.textContent = '查看原文（由 Google 翻译）';
  api.processComment(simpComment);
  assert.equal(simpBtn.classList.contains('yt-zhcn-hidden-native-btn'), false);

  // Case 2: Traditional comment with an unrelated visible ytd-tri-state-button-view-model -> still gets local button
  const tradComment = new MockElement('ytd-comment-view-model');
  const tradContent = new MockElement('div', { id: 'content-text', text: '這個頻道真的是寶藏，這種品質的內容還更新的這麼快！' });
  const unrelatedTriState = new MockElement('ytd-tri-state-button-view-model', { text: '点赞' });
  const actionBar = new MockElement('div', { id: 'action-buttons' });
  tradComment.appendChild(tradContent);
  tradComment.appendChild(unrelatedTriState);
  tradComment.appendChild(actionBar);

  api.processComment(tradComment);
  const localBtn = tradComment.querySelector('.yt-zhcn-local-t2s-btn');
  assert.ok(localBtn, 'local Traditional->Simplified button should be inserted');
  assert.equal(localBtn.textContent, '转为简体中文');

  // Clicking toggles to Simplified and back to original
  localBtn.click();
  assert.equal(tradContent.textContent, '这个频道真的是宝藏，这种品质的内容还更新的这么快！');
  assert.equal(localBtn.textContent, '查看原文（本地繁转简）');
  localBtn.click();
  assert.equal(tradContent.textContent, '這個頻道真的是寶藏，這種品質的內容還更新的這麼快！');
  assert.equal(localBtn.textContent, '转为简体中文');

  // Diagnostic helper
  const status = sandbox.__ytForceZhCNStatus();
  assert.equal(status.version, '1.4.0');
  assert.equal(status.openccLoaded, true);
});

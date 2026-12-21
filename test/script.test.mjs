import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.resolve(__dirname, '..', 'youtube-comment-translate-zh-cn.user.js');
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
  ['讚', '赞'],
  ['講', '讲'],
  ['聽', '听'],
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
      if (part === '[hidden]') return Boolean(el.hidden) || el.getAttribute('hidden') !== null;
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
  constructor(value, notifyMutation = null) {
    this.nodeType = 3;
    this._nodeValue = value;
    this.parentElement = null;
    this.isConnected = true;
    this._notifyMutation = notifyMutation;
  }
  get nodeValue() {
    return this._nodeValue;
  }
  set nodeValue(v) {
    const next = String(v);
    if (next === this._nodeValue) return;
    this._nodeValue = next;
    if (this._notifyMutation) {
      this._notifyMutation({ type: 'characterData', target: this, addedNodes: [] });
    }
  }
  get textContent() {
    return this._nodeValue;
  }
  set textContent(v) {
    this.nodeValue = String(v);
  }
}

class MockElement {
  constructor(
    tagName,
    { id = '', classes = [], text = '', hidden = false, display = 'block', position = 'static', offsetParent = {}, notifyMutation = null } = {}
  ) {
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
    this._position = position;
    this._offsetParent = offsetParent;
    this._notifyMutation = notifyMutation;
    this.isConnected = true;
    if (text) this.appendChild(new MockTextNode(text, notifyMutation));
  }
  get offsetParent() {
    if (this.classList.contains('yt-zhcn-hidden-native-btn')) return null;
    let cur = this;
    while (cur) {
      if (cur.hidden || cur._display === 'none' || cur.classList.contains('yt-zhcn-hidden-native-btn')) {
        return null;
      }
      cur = cur.parentElement;
    }
    return this._offsetParent;
  }
  set offsetParent(v) {
    this._offsetParent = v;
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
    if (v !== '') {
      const textNode = new MockTextNode(String(v), this._notifyMutation);
      this.appendChild(textNode);
    }
  }
  appendChild(child) {
    if (child.parentElement) {
      const idx = child.parentElement.children.indexOf(child);
      if (idx >= 0) child.parentElement.children.splice(idx, 1);
    }
    child.parentElement = this;
    if (!child._notifyMutation && this._notifyMutation) {
      const propagate = (n) => {
        n._notifyMutation = this._notifyMutation;
        for (const c of n.children || []) propagate(c);
      };
      propagate(child);
    }
    this.children.push(child);
    if (this._notifyMutation) {
      this._notifyMutation({ type: 'childList', target: this, addedNodes: [child] });
    }
    return child;
  }
  insertBefore(newNode, refNode) {
    const idx = this.children.indexOf(refNode);
    if (idx < 0) return this.appendChild(newNode);
    newNode.parentElement = this;
    if (!newNode._notifyMutation && this._notifyMutation) {
      newNode._notifyMutation = this._notifyMutation;
    }
    this.children.splice(idx, 0, newNode);
    if (this._notifyMutation) {
      this._notifyMutation({ type: 'childList', target: this, addedNodes: [newNode] });
    }
    return newNode;
  }
  remove() {
    if (!this.parentElement) return;
    const parent = this.parentElement;
    const idx = parent.children.indexOf(this);
    if (idx >= 0) parent.children.splice(idx, 1);
    this.parentElement = null;
    if (parent._notifyMutation) {
      parent._notifyMutation({ type: 'childList', target: parent, addedNodes: [] });
    }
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
  const observers = [];
  let observerDeliveries = 0;
  const rafQueue = [];

  function notifyMutation(record) {
    for (const obs of observers) {
      obs._enqueue(record);
    }
  }

  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._records = [];
      this._scheduled = false;
      this._observing = false;
    }
    observe() {
      if (!this._observing) {
        this._observing = true;
        observers.push(this);
      }
    }
    takeRecords() {
      const out = this._records;
      this._records = [];
      return out;
    }
    _enqueue(record) {
      if (!this._observing) return;
      this._records.push(record);
      if (!this._scheduled) {
        this._scheduled = true;
        queueMicrotask(() => {
          this._scheduled = false;
          if (this._records.length === 0) return;
          const batch = this.takeRecords();
          observerDeliveries += 1;
          this._cb(batch, this);
        });
      }
    }
  }

  class MockXMLHttpRequest {
    constructor() {
      this.readyState = 0;
    }
    open(method, url, async = true) {
      this._method = method;
      this._url = url;
      this._async = async;
      this.readyState = 1;
    }
    send(body) {
      this.readyState = 4;
      xhrCalls.push({ method: this._method, url: this._url, async: this._async, body });
    }
  }

  const head = new MockElement('head', { notifyMutation });
  const body = new MockElement('body', { notifyMutation });
  const docEl = new MockElement('html', { notifyMutation });
  docEl.appendChild(head);
  docEl.appendChild(body);

  const mockDocument = {
    readyState: 'loading',
    head,
    body,
    documentElement: docEl,
    createElement(tag) {
      return new MockElement(tag, { notifyMutation });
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
      return {
        display: el.classList.contains('yt-zhcn-hidden-native-btn') ? 'none' : (el._display ?? 'block'),
        position: el._position ?? 'static',
      };
    },
    requestAnimationFrame(cb) {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    MutationObserver: MockMutationObserver,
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

  function flushRaf() {
    const pending = rafQueue.splice(0, rafQueue.length);
    for (const cb of pending) cb();
  }

  return {
    sandbox,
    api: captured,
    fetchCalls,
    xhrCalls,
    mockDocument,
    flushRaf,
    getRafCount: () => rafQueue.length,
    getObserverDeliveries: () => observerDeliveries,
  };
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
  assert.equal(api.replaceLabel('翻譯成中文 (台灣)'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('翻譯成繁體中文'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('翻譯成中文'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('翻译成英文'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('Translate to Chinese (Traditional)'), 'Translate to Chinese (Simplified)');
  assert.equal(api.replaceLabel('Translate to English'), 'Translate to Chinese (Simplified)');
  assert.equal(api.replaceLabel('Translate to Chinese (Simplified)'), 'Translate to Chinese (Simplified)');
  assert.equal(api.replaceLabel('翻译成中文（简体）'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('查看原文（由 Google 翻译）'), '查看原文（由 Google 翻译）');
});

test('isPureSimplifiedChinese distinguishes pure Simplified (including brand names & kaomoji) from mixed, foreign, and Traditional comments', () => {
  const { api } = createTestEnv();
  assert.equal(api.isPureSimplifiedChinese('建议看原文章、朗读版两天前已经发了🎉', false), true);
  assert.equal(api.isPureSimplifiedChinese('@user https://example.com 真的不错！', false), true);
  assert.equal(api.isPureSimplifiedChinese('@김철수 真的太好看了！', false), true);
  assert.equal(api.isPureSimplifiedChinese('这个视频真的很好看 #YouTube', false), true);
  assert.equal(api.isPureSimplifiedChinese('讲得太好了 ヽ(✿ﾟ▽ﾟ)ノ', false), true);
  assert.equal(api.isPureSimplifiedChinese('我的宝藏频道の日常更新', false), true);
  assert.equal(api.isPureSimplifiedChinese('YouTube 评论区终于正常了', false), true);
  assert.equal(api.isPureSimplifiedChinese('MacBook Pro 这个屏幕素质真的无敌了', false), true);
  assert.equal(api.isPureSimplifiedChinese('这个视频 really awesome!', false), false);
  assert.equal(api.isPureSimplifiedChinese('This looks like an AI movie.', false), false);
  assert.equal(api.isPureSimplifiedChinese('すごく面白い動画でした', false), false);
  assert.equal(api.isPureSimplifiedChinese('続編希望です', false), false);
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
  assert.equal(status.version, '1.4.2');
  assert.equal(status.openccLoaded, true);
});

test('readVarint handles 64-bit varints without low-bit truncation and rejects >10-byte varints', () => {
  const { api } = createTestEnv();

  // 10-byte uint64 whose lower bits equal 22 (0x16) and bit 63 is 1 -> must NOT match ACTION_TRANSLATE (22)
  const bigVarintField1 = new Uint8Array([
    0x08, // field 1, wireType 0
    0x96, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01,
  ]);
  const inner = fieldBytes(31, fieldBytes(4, 'zh-TW'));
  const combined = Buffer.concat([Buffer.from(bigVarintField1), inner]);
  const parsed = api.parseFields(new Uint8Array(combined));
  assert.ok(parsed, 'valid 10-byte uint64 varint should parse');
  assert.notEqual(parsed[0].varintVal, 22, 'must not truncate high bits into 22');
  assert.deepEqual(Buffer.from(api.encodeFields(parsed)), combined, 'must round-trip 10-byte varint losslessly');

  // 11-byte malformed varint -> must return null
  const invalid11Bytes = new Uint8Array(11).fill(0x80);
  invalid11Bytes[10] = 0x00;
  assert.equal(api.readVarint(invalid11Bytes, 0), null);
});

test('patchedFetch preserves Blob MIME type and XMLHttpRequest rewrites binary & async gzip payloads', async () => {
  const { sandbox, api, fetchCalls, xhrCalls } = createTestEnv();

  const payload = JSON.stringify({
    context: { client: { hl: 'zh-TW' } },
    actions: [buildActionToken({ actionType: 22, lang: 'zh-TW' })],
  });

  // Fetch with typed Blob body -> preserves application/json Blob type
  const typedBlob = new Blob([payload], { type: 'application/json' });
  await sandbox.fetch('https://www.youtube.com/youtubei/v1/comment/perform_comment_action', {
    method: 'POST',
    body: typedBlob,
  });
  const outBlob = fetchCalls[0].init.body;
  assert.ok(outBlob instanceof Blob);
  assert.equal(outBlob.type, 'application/json');
  const blobJson = JSON.parse(await outBlob.text());
  assert.equal(blobJson.context.client.hl, 'zh-CN');

  // XHR with plain Uint8Array body (synchronous rewrite)
  const xhrBin = new sandbox.XMLHttpRequest();
  xhrBin.open('POST', 'https://www.youtube.com/youtubei/v1/comment/perform_comment_action');
  xhrBin.send(new TextEncoder().encode(payload));
  assert.equal(xhrCalls.length, 1);
  const binJson = JSON.parse(new TextDecoder().decode(xhrCalls[0].body));
  assert.equal(binJson.context.client.hl, 'zh-CN');
  assert.equal(decodeActionLang(binJson.actions[0], api.parseFields), 'zh-CN');

  // Async XHR with gzipped Uint8Array body
  const gzipped = await api.gzipText(payload);
  const xhrGzip = new sandbox.XMLHttpRequest();
  xhrGzip.open('POST', 'https://www.youtube.com/youtubei/v1/comment/perform_comment_action', true);
  xhrGzip.send(gzipped);
  // Wait for async decompression/recompression
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(xhrCalls.length, 2);
  assert.equal(api.isGzipBytes(xhrCalls[1].body), true);
  const xhrGzipJson = JSON.parse(await api.gunzipToText(xhrCalls[1].body));
  assert.equal(xhrGzipJson.context.client.hl, 'zh-CN');
  assert.equal(decodeActionLang(xhrGzipJson.actions[0], api.parseFields), 'zh-CN');
});

test('hidden ancestor native button and SPA node reuse do not block local Traditional->Simplified button', () => {
  const { api } = createTestEnv();

  // Case 1: Outer #translate-button has [hidden] or display:none, inner ytd-tri-state-button-view-model is display:inline-block
  const comment = new MockElement('ytd-comment-view-model');
  const content = new MockElement('div', { id: 'content-text', text: '這個頻道真的超讚 (つ✧ω✧)つ' });
  const hiddenWrapper = new MockElement('div', { id: 'translate-button', display: 'none' });
  const innerBtn = new MockElement('ytd-tri-state-button-view-model', {
    text: '翻譯成中文',
    display: 'inline-block',
  });
  hiddenWrapper.appendChild(innerBtn);
  comment.appendChild(content);
  comment.appendChild(hiddenWrapper);

  assert.equal(api.findNativeTranslateBtn(comment), null);
  api.processComment(comment);
  assert.ok(comment.querySelector('.yt-zhcn-local-t2s-btn'), 'should add local button when native button ancestor is hidden');

  // Case 2: SPA reuses a pure-Simplified comment DOM (with yt-zhcn-hidden-native-btn) for a Traditional comment where YouTube sets hidden=true
  const reusedComment = new MockElement('ytd-comment-view-model');
  const reusedContent = new MockElement('div', { id: 'content-text', text: '建议看原文章、朗读版两天前已经发了' });
  const reusedNativeBtn = new MockElement('ytd-tri-state-button-view-model', { text: '翻译成中文（台湾）' });
  reusedComment.appendChild(reusedContent);
  reusedComment.appendChild(reusedNativeBtn);

  api.processComment(reusedComment);
  assert.equal(reusedNativeBtn.classList.contains('yt-zhcn-hidden-native-btn'), true);

  // YouTube SPA rebinds data to a Traditional comment and hides native button wrapper without clearing its text/classes
  const reusedWrapper = new MockElement('div', { id: 'translate-button' });
  reusedComment.insertBefore(reusedWrapper, reusedNativeBtn);
  reusedWrapper.appendChild(reusedNativeBtn);

  reusedContent.textContent = '這個軟件的網路設定很簡單';
  reusedWrapper._display = 'none';
  api.processComment(reusedComment);

  assert.equal(reusedNativeBtn.classList.contains('yt-zhcn-hidden-native-btn'), false, 'stale hidden class should be cleaned');
  const localBtn = reusedComment.querySelector('.yt-zhcn-local-t2s-btn');
  assert.ok(localBtn, 'local button must be created after SPA reuse');

  // Also test SPA reuse where YouTube sets [hidden] directly on the previously script-hidden native button
  reusedWrapper._display = 'block';
  reusedNativeBtn.hidden = false;
  reusedContent.textContent = '真的非常棒的分享';
  api.processComment(reusedComment);
  assert.equal(reusedNativeBtn.classList.contains('yt-zhcn-hidden-native-btn'), true);

  reusedNativeBtn.hidden = true;
  reusedContent.textContent = '這首歌真的很好聽';
  api.processComment(reusedComment);
  assert.equal(reusedNativeBtn.classList.contains('yt-zhcn-hidden-native-btn'), false);
  assert.ok(reusedComment.querySelector('.yt-zhcn-local-t2s-btn'));
});

test('MutationObserver drains self-mutations via takeRecords, ignores player zone, and validates injected CSS', async () => {
  const { api, mockDocument, flushRaf, getRafCount, getObserverDeliveries } = createTestEnv();

  api.startObserver();

  // Style check: must not contain invalid `font: ... inherit` shorthand
  const styleEl = mockDocument.getElementById('yt-zhcn-local-t2s-style');
  assert.ok(styleEl);
  assert.ok(!styleEl.textContent.includes('inherit; font-family') && !/font:\s*500/.test(styleEl.textContent));
  assert.ok(styleEl.textContent.includes('font-size: 12px;'));
  assert.ok(styleEl.textContent.includes('--yt-sys-color-baseline--text-secondary'));
  assert.ok(styleEl.textContent.includes('--yt-sys-color-baseline--text-primary'));
  assert.ok(styleEl.textContent.includes('html[dark] .yt-zhcn-local-t2s-btn:hover'));
  assert.ok(styleEl.textContent.includes('text-decoration: underline;'));

  // Mutations inside #movie_player should be completely ignored (no rAF scheduled)
  const player = new MockElement('div', { id: 'movie_player' });
  mockDocument.body.appendChild(player);
  await Promise.resolve();
  flushRaf();
  const deliveriesBeforePlayerNoise = getObserverDeliveries();
  player.appendChild(new MockElement('span', { text: '0:01 / 10:00' }));
  await Promise.resolve();
  assert.equal(getRafCount(), 0, 'player mutations must not schedule rAF');
  assert.equal(getObserverDeliveries(), deliveriesBeforePlayerNoise + 1);

  // Appending a Traditional comment triggers observer -> 1 rAF flush -> self-inserted local button must NOT re-trigger observer
  const tradComment = new MockElement('ytd-comment-view-model');
  const tradContent = new MockElement('div', { id: 'content-text', text: '這個頻道真的是寶藏' });
  tradComment.appendChild(tradContent);
  mockDocument.body.appendChild(tradComment);

  await Promise.resolve();
  assert.equal(getRafCount(), 1);
  const deliveriesBeforeFlush = getObserverDeliveries();
  flushRaf();
  await Promise.resolve();

  assert.equal(getRafCount(), 0, 'self-mutation during flush must be drained by takeRecords() without scheduling another rAF');
  assert.equal(getObserverDeliveries(), deliveriesBeforeFlush, 'takeRecords() prevents self-mutation microtask delivery');

  const localBtn = tradComment.querySelector('.yt-zhcn-local-t2s-btn');
  assert.ok(localBtn);

  // Clicking toggle twice also drains self-mutations cleanly
  localBtn.click();
  await Promise.resolve();
  assert.equal(getRafCount(), 0, 'toggleLocalT2S must not schedule rAF');
  assert.equal(tradContent.textContent, '这个频道真的是宝藏');

  localBtn.click();
  await Promise.resolve();
  assert.equal(getRafCount(), 0);
  assert.equal(tradContent.textContent, '這個頻道真的是寶藏');
});

test('cleanCommentText keeps unspaced Chinese @/# comments intact for detection and hiding', () => {
  const { api } = createTestEnv();

  assert.equal(api.isPureSimplifiedChinese('@HeiTu9999说得太对了', false), true);
  assert.equal(api.isPureSimplifiedChinese('支持#这个频道', false), true);
  assert.equal(api.isPureSimplifiedChinese('支持 @王介亨 说的太对了', false), true);

  // Unspaced Traditional @mention -> must still get local button
  const tradMention = new MockElement('ytd-comment-view-model');
  tradMention.appendChild(new MockElement('div', { id: 'content-text', text: '@王介亨說的太對了' }));
  api.processComment(tradMention);
  assert.ok(tradMention.querySelector('.yt-zhcn-local-t2s-btn'), 'unspaced @mention Traditional comment must get local button');

  // Unspaced Traditional #hashtag -> must still get local button
  const tradTag = new MockElement('ytd-comment-view-model');
  tradTag.appendChild(new MockElement('div', { id: 'content-text', text: '#這個頻道真的是寶藏' }));
  api.processComment(tradTag);
  assert.ok(tradTag.querySelector('.yt-zhcn-local-t2s-btn'), 'unspaced #hashtag Traditional comment must get local button');

  // Unspaced Simplified @mention with native translate button -> must still hide it
  const simpMention = new MockElement('ytd-comment-view-model');
  simpMention.appendChild(new MockElement('div', { id: 'content-text', text: '@HeiTu9999说得太对了' }));
  const simpBtn = new MockElement('ytd-tri-state-button-view-model', { text: '翻译成中文（台湾）' });
  simpMention.appendChild(simpBtn);
  api.processComment(simpMention);
  assert.equal(simpBtn.classList.contains('yt-zhcn-hidden-native-btn'), true);
});

test('LABEL_RULES skips already-normalized Simplified label while normalizing half-width parens', () => {
  const { api } = createTestEnv();
  const zhRule = api.LABEL_RULES[0].re;
  zhRule.lastIndex = 0;
  assert.equal(zhRule.test('翻译成中文（简体）'), false, 'already normalized label must not match');
  assert.equal(api.replaceLabel('翻译成中文(简体)'), '翻译成中文（简体）');
  assert.equal(api.replaceLabel('翻译成中文（台湾）'), '翻译成中文（简体）');
});

test('async XHR gzip rewrite copies buffer so caller mutation after send() cannot corrupt payload', async () => {
  const { sandbox, api, xhrCalls } = createTestEnv();
  const payload = JSON.stringify({
    context: { client: { hl: 'zh-TW' } },
    actions: [buildActionToken({ actionType: 22, lang: 'zh-TW' })],
  });
  const gzipped = await api.gzipText(payload);

  const xhr = new sandbox.XMLHttpRequest();
  xhr.open('POST', 'https://www.youtube.com/youtubei/v1/comment/perform_comment_action', true);
  xhr.send(gzipped);
  // Simulate caller synchronously reusing/overwriting the buffer immediately after send() returns
  gzipped.fill(0);

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(xhrCalls.length, 1);
  assert.equal(api.isGzipBytes(xhrCalls[0].body), true);
  const decoded = JSON.parse(await api.gunzipToText(xhrCalls[0].body));
  assert.equal(decoded.context.client.hl, 'zh-CN');
  assert.equal(decodeActionLang(decoded.actions[0], api.parseFields), 'zh-CN');
});

test('ignoreSelfMutations preserves pre-existing queued external mutations while discarding self-mutations', async () => {
  const { api, mockDocument, flushRaf, getRafCount } = createTestEnv();
  api.startObserver();

  // First Traditional comment gets a local button
  const c1 = new MockElement('ytd-comment-view-model');
  const c1Content = new MockElement('div', { id: 'content-text', text: '這個軟件很好用' });
  c1.appendChild(c1Content);
  mockDocument.body.appendChild(c1);
  await Promise.resolve();
  flushRaf();
  const c1Btn = c1.querySelector('.yt-zhcn-local-t2s-btn');
  assert.ok(c1Btn);

  // External comment appended in the same tick right before toggleLocalT2S executes (record still queued in observer)
  const c2 = new MockElement('ytd-comment-view-model');
  const c2Content = new MockElement('div', { id: 'content-text', text: '這個頻道真的是寶藏' });
  c2.appendChild(c2Content);
  mockDocument.body.appendChild(c2);

  // Click c1Btn synchronously before the observer microtask fires
  c1Btn.click();
  assert.equal(c1Content.textContent, '这个软件很好用');
  assert.equal(getRafCount(), 1, 'pre-existing external mutation record must be preserved and scheduled');

  flushRaf();
  await Promise.resolve();
  assert.ok(c2.querySelector('.yt-zhcn-local-t2s-btn'), 'external comment c2 must be processed after flush');
  assert.equal(getRafCount(), 0, 'self-mutation from c2 local button insertion must still be drained');
});

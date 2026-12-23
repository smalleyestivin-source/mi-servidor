/*
 * CodeIDE Mobile API
 * ---------------------------------------------------------------------------
 * A mobile-first compatibility layer for VS Code-style extensions.
 *
 * IMPORTANT
 * This file is an Extension Host-side API shim and mobile UI translation
 * contract. It is NOT the Microsoft VS Code implementation and does not make
 * every desktop extension compatible by itself. It supplies a substantial
 * reusable core, contribution parsing, extension lifecycle, API primitives,
 * and adapters to CodeIDE's existing Linux terminal / filesystem / UI.
 *
 * Runtime: Node.js 18+ recommended (works with newer Node releases).
 * Dependencies: Node built-ins only.
 * License: original CodeIDE implementation. It is not affiliated with
 * Microsoft. VS Code is a trademark of Microsoft.
 *
 * INTEGRATION OVERVIEW
 *   const CodeIDE = require('./codeide-mobile-api.js');
 *   const host = {
 *     fs: { ... },                 // asynchronous filesystem adapter
 *     ui: { ... },                 // mobile renderer adapter
 *     terminal: { ... },           // connect to YOUR existing Linux terminal
 *     permissions: { request },    // explicit permission prompts
 *     storage: { ... },             // optional key/value persistence
 *     browserExtensions: { ... },  // optional WebWorker/browser host
 *     rpc: { request, notify }      // optional generic RPC transport
 *   };
 *   const runtime = new CodeIDE.ExtensionRuntime({ host, ...options });
 *   await runtime.scanExtensionsDirectory('/path/to/extensions');
 *   await runtime.start();
 *   // Optional: runtime.attachBridge(new CodeIDE.RpcPeer(transport));
 *
 * The file must run inside CodeIDE's Node.js Linux Extension Host process.
 * ExtensionRuntime installs the CommonJS `require('vscode')` shim automatically.
 * Native ESM extensions need a separate Node loader/import-map integration;
 * Module._load cannot intercept native ESM imports. Keep this Extension Host
 * separate from the Android WebView/UI process and connect it with RpcPeer.
 * The Android host must enforce WebView sandboxing and a strict CSP for webviews.
 *
 * TERMINAL SECURITY
 * Extensions are executable programs. A permission prompt is not a sandbox.
 * Any extension granted execution inside the same Linux user/process may be
 * able to access files and processes available to that account. Use a separate
 * low-privilege PRoot/workspace when possible and do not run unknown packages.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CodeIDEMobileAPI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '0.4.2-dev';
  const API_COMPATIBILITY_TARGET = 'VS Code Extension API (compatibility subset; capability-reported)';
  const isObject = (v) => v !== null && typeof v === 'object';
  const isFn = (v) => typeof v === 'function';
  const asArray = (v) => Array.isArray(v) ? v : (v == null ? [] : [v]);
  const clone = (v) => v == null ? v : JSON.parse(JSON.stringify(v));
  const noop = () => {};
  // Portability: the core also runs in a browser / WebView Worker (no Node). Node's path is used when it exists.
  const nodeRequire = typeof require === 'function' ? require : null;
  const posixPath = (() => {
    const norm = (p) => { const abs = String(p).startsWith('/'); const out = []; for (const s of String(p).split('/')) { if (!s || s === '.') continue; if (s === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); } else out.push(s); } return (abs ? '/' : '') + out.join('/') || (abs ? '/' : '.'); };
    const resolve = (...a) => { let r = ''; for (let i = a.length - 1; i >= 0 && !r.startsWith('/'); i--) { if (a[i]) r = a[i] + (r ? '/' + r : ''); } return norm(r.startsWith('/') ? r : '/' + r); };
    return {
      sep: '/', normalize: norm, resolve, isAbsolute: (p) => String(p).startsWith('/'),
      join: (...a) => norm(a.filter((x) => x !== '').join('/')),
      relative: (from, to) => { const f = resolve(from).split('/').filter(Boolean), t = resolve(to).split('/').filter(Boolean); let i = 0; while (i < f.length && i < t.length && f[i] === t[i]) i++; return [...f.slice(i).map(() => '..'), ...t.slice(i)].join('/'); },
      dirname: (p) => { const n = norm(p); const i = n.lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : n.slice(0, i); },
      basename: (p, e) => { const b = String(p).split('/').filter(Boolean).pop() || ''; return e && b.endsWith(e) ? b.slice(0, -e.length) : b; },
      extname: (p) => { const b = String(p).split('/').pop(); const m = /\.[^.]*$/.exec(b); return m && m.index > 0 ? m[0] : ''; }
    };
  })();
  const pathModule = () => (nodeRequire ? nodeRequire('path') : posixPath);

  // SHA-256 en JavaScript puro: respaldo cuando no hay crypto.subtle (p. ej. un iframe/Worker aislado, que no es "contexto seguro").
  // Solo se usa si no existe nada mejor; el resultado debe coincidir bit a bit con el SHA-256 estándar (ver test-hash-fallback.js).
  const SHA256_K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  function sha256Pure(data) {
    const len = data.length; const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6); padded.set(data); padded[len] = 0x80;
    const dv = new DataView(padded.buffer); dv.setUint32(padded.length - 8, Math.floor(len / 0x20000000), false); dv.setUint32(padded.length - 4, (len << 3) >>> 0, false);
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]); const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) { const s0 = rotr(w[i-15], 7) ^ rotr(w[i-15], 18) ^ (w[i-15] >>> 3); const s1 = rotr(w[i-2], 17) ^ rotr(w[i-2], 19) ^ (w[i-2] >>> 10); w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0; }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25); const ch = (e & f) ^ (~e & g); const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22); const mj = (a & b) ^ (a & c) ^ (b & c); const t2 = (S0 + mj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0; H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
  }

  class CodeIDEError extends Error {
    constructor(message, code = 'CODEIDE_ERROR', details) {
      super(message); this.name = 'CodeIDEError'; this.code = code; this.details = details;
    }
  }
  class CapabilityUnavailableError extends CodeIDEError {
    constructor(capability, details) {
      super(`The host has not connected the required capability: ${capability}`, 'CAPABILITY_UNAVAILABLE', details);
      this.capability = capability;
    }
  }
  class PermissionDeniedError extends CodeIDEError {
    constructor(permission, reason) {
      super(`Permission denied: ${permission}${reason ? ` (${reason})` : ''}`, 'PERMISSION_DENIED');
      this.permission = permission;
    }
  }

  class Disposable {
    constructor(fn = noop) { this._fn = fn; this.isDisposed = false; }
    dispose() {
      if (this.isDisposed) return;
      this.isDisposed = true;
      const fn = this._fn; this._fn = noop;
      try { fn(); } catch (_) { /* disposal must not crash the host */ }
    }
    static from(...items) { return new Disposable(() => items.forEach((item) => item && item.dispose && item.dispose())); }
  }

  class RpcPeer {
    constructor(transport, options = {}) {
      if (!transport || !isFn(transport.send)) throw new TypeError('RpcPeer requires a transport with send(message)');
      this.transport = transport; this.options = { timeout: 30000, ...options };
      this.pending = new Map(); this.handlers = new Map(); this.notificationHandlers = new Map(); this._nextId = 1; this._disposed = false;
      this._transportSubscription = isFn(transport.onMessage) ? transport.onMessage((message) => this.receive(message)) : undefined;
    }
    request(method, params, options = {}) {
      if (this._disposed) return Promise.reject(new CodeIDEError('RPC peer is disposed', 'RPC_DISPOSED'));
      const id = this._nextId++; const timeout = options.timeout ?? this.options.timeout;
      return new Promise((resolve, reject) => {
        const timer = timeout > 0 ? setTimeout(() => { this.pending.delete(id); reject(new CodeIDEError(`RPC request timed out: ${method}`, 'RPC_TIMEOUT', { method, id })); }, timeout) : undefined;
        this.pending.set(id, { resolve, reject, timer, method });
        try { this.transport.send({ jsonrpc: '2.0', id, method, params }); }
        catch (error) { if (timer) clearTimeout(timer); this.pending.delete(id); reject(error); }
      });
    }
    notify(method, params) {
      if (this._disposed) throw new CodeIDEError('RPC peer is disposed', 'RPC_DISPOSED');
      this.transport.send({ jsonrpc: '2.0', method, params });
    }
    handle(method, handler) {
      if (!isFn(handler)) throw new TypeError('RPC handler must be a function');
      this.handlers.set(method, handler);
      return new Disposable(() => { if (this.handlers.get(method) === handler) this.handlers.delete(method); });
    }
    onNotification(method, handler) {
      if (!this.notificationHandlers.has(method)) this.notificationHandlers.set(method, new Set());
      const set = this.notificationHandlers.get(method); set.add(handler);
      return new Disposable(() => { set.delete(handler); if (!set.size) this.notificationHandlers.delete(method); });
    }
    async receive(message) {
      if (!message || message.jsonrpc !== '2.0') return;
      if (Object.prototype.hasOwnProperty.call(message, 'id') && !message.method) {
        const pending = this.pending.get(message.id); if (!pending) return;
        this.pending.delete(message.id); if (pending.timer) clearTimeout(pending.timer);
        if (message.error) pending.reject(new CodeIDEError(message.error.message || 'Remote RPC error', message.error.code || 'REMOTE_ERROR', message.error.data));
        else pending.resolve(message.result);
        return;
      }
      if (!message.method) return;
      if (!Object.prototype.hasOwnProperty.call(message, 'id')) {
        for (const handler of this.notificationHandlers.get(message.method) || []) { try { await handler(message.params); } catch (_) { /* notifications have no response channel */ } }
        return;
      }
      const handler = this.handlers.get(message.method);
      if (!handler) { this.transport.send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } }); return; }
      try {
        const result = await handler(message.params);
        this.transport.send({ jsonrpc: '2.0', id: message.id, result: result === undefined ? null : result });
      } catch (error) {
        this.transport.send({ jsonrpc: '2.0', id: message.id, error: { code: error.code || -32000, message: error.message || String(error), data: error.details } });
      }
    }
    dispose() {
      if (this._disposed) return; this._disposed = true;
      if (this._transportSubscription && this._transportSubscription.dispose) this._transportSubscription.dispose();
      for (const pending of this.pending.values()) { if (pending.timer) clearTimeout(pending.timer); pending.reject(new CodeIDEError('RPC peer disposed', 'RPC_DISPOSED')); }
      this.pending.clear(); this.handlers.clear(); this.notificationHandlers.clear();
    }
  }

  function createProcessTransport(processObject = process) {
    if (!processObject || !isFn(processObject.send) || !isFn(processObject.on)) throw new CodeIDEError('This process does not expose an IPC channel. Start the Extension Host with an IPC-enabled child process.', 'IPC_UNAVAILABLE');
    const emitter = new Emitter();
    const listener = (message) => emitter.fire(message);
    processObject.on('message', listener);
    return {
      send(message) { processObject.send(message); },
      onMessage(listenerFn) { const subscription = emitter.event(listenerFn); return Disposable.from(subscription, new Disposable(() => processObject.off && processObject.off('message', listener))); },
      dispose() { emitter.dispose(); processObject.off && processObject.off('message', listener); }
    };
  }

  class Emitter {
    constructor(onFirstListenerAdd, onLastListenerRemove) {
      this.listeners = new Set(); this.disposed = false;
      this.onFirstListenerAdd = onFirstListenerAdd || noop;
      this.onLastListenerRemove = onLastListenerRemove || noop;
      this.event = (listener, thisArg, disposables) => {
        if (this.disposed) return new Disposable();
        const wrapped = thisArg ? listener.bind(thisArg) : listener;
        const wasEmpty = this.listeners.size === 0;
        this.listeners.add(wrapped);
        if (wasEmpty) this.onFirstListenerAdd();
        const sub = new Disposable(() => {
          const had = this.listeners.delete(wrapped);
          if (had && this.listeners.size === 0) this.onLastListenerRemove();
        });
        if (Array.isArray(disposables)) disposables.push(sub);
        return sub;
      };
    }
    fire(value) {
      if (this.disposed) return;
      for (const listener of [...this.listeners]) {
        try { listener(value); } catch (error) { if (typeof console !== 'undefined' && console.error) console.error('[CodeIDE Mobile API] Event listener failed:', error); }
      }
    }
    dispose() { this.disposed = true; this.listeners.clear(); }
  }

  class CancellationToken {
    constructor() {
      this._cancelled = false;
      this._emitter = new Emitter();
      this.onCancellationRequested = this._emitter.event;
    }
    get isCancellationRequested() { return this._cancelled; }
    _cancel() { if (!this._cancelled) { this._cancelled = true; this._emitter.fire(undefined); this._emitter.dispose(); } }
  }
  CancellationToken.None = Object.freeze({ isCancellationRequested: false, onCancellationRequested: () => new Disposable() });
  class CancellationTokenSource {
    constructor(parent) {
      this.token = new CancellationToken();
      this._parent = parent && parent.onCancellationRequested ? parent.onCancellationRequested(() => this.cancel()) : undefined;
    }
    cancel() { this.token._cancel(); }
    dispose() { this.cancel(); this._parent && this._parent.dispose(); }
  };

  class Uri {
    constructor(scheme, authority, path, query = '', fragment = '') {
      this.scheme = scheme || 'file'; this.authority = authority || ''; this.path = path || '';
      this.query = query || ''; this.fragment = fragment || '';
    }
    get fsPath() {
      if (this.scheme !== 'file') return this.path;
      try { return decodeURIComponent(this.path); } catch (_) { return this.path; }
    }
    get hasAuthority() { return !!this.authority; }
    get hasQuery() { return !!this.query; }
    get hasFragment() { return !!this.fragment; }
    with(change = {}) { return new Uri(change.scheme ?? this.scheme, change.authority ?? this.authority, change.path ?? this.path, change.query ?? this.query, change.fragment ?? this.fragment); }
    toString(skipEncoding = false) {
      const enc = (s) => skipEncoding ? s : encodeURI(s).replace(/#/g, '%23').replace(/\?/g, '%3F');
      const auth = this.authority ? `//${this.authority}` : (this.scheme === 'file' ? '//' : '');
      return `${this.scheme}:${auth}${enc(this.path)}${this.query ? `?${this.query}` : ''}${this.fragment ? `#${this.fragment}` : ''}`;
    }
    toJSON() { return { scheme: this.scheme, authority: this.authority, path: this.path, query: this.query, fragment: this.fragment }; }
    static parse(value) {
      if (value instanceof Uri) return value;
      const text = String(value || '');
      const match = text.match(/^([a-zA-Z][\w+.-]*):(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/);
      if (!match) throw new CodeIDEError(`Invalid URI: ${text}`, 'INVALID_URI');
      return new Uri(match[1], match[2] || '', decodeURI(match[3] || ''), match[4] || '', match[5] || '');
    }
    static file(path) {
      const normalized = String(path).replace(/\\/g, '/');
      return new Uri('file', '', normalized.startsWith('/') ? normalized : `/${normalized}`);
    }
    static joinPath(base, ...segments) {
      const path = posixPath.join(base.path, ...segments.map(String));
      return base.with({ path });
    }
  }

  class Position {
    constructor(line, character) {
      this.line = Math.max(0, Number(line) || 0); this.character = Math.max(0, Number(character) || 0);
    }
    isBefore(other) { return this.compareTo(other) < 0; }
    isBeforeOrEqual(other) { return this.compareTo(other) <= 0; }
    isAfter(other) { return this.compareTo(other) > 0; }
    isAfterOrEqual(other) { return this.compareTo(other) >= 0; }
    isEqual(other) { return this.line === other.line && this.character === other.character; }
    compareTo(other) { return this.line === other.line ? this.character - other.character : this.line - other.line; }
    translate(lineDelta = 0, characterDelta = 0) { return new Position(this.line + lineDelta, this.character + characterDelta); }
    with(line, character) { return new Position(line ?? this.line, character ?? this.character); }
  }
  class Range {
    constructor(startLineOrPosition, startCharacterOrPosition, endLine, endCharacter) {
      let start, end;
      if (startLineOrPosition instanceof Position && startCharacterOrPosition instanceof Position) {
        start = startLineOrPosition; end = startCharacterOrPosition;
      } else {
        start = new Position(startLineOrPosition, startCharacterOrPosition);
        end = new Position(endLine, endCharacter);
      }
      if (start.isAfter(end)) { this.start = end; this.end = start; } else { this.start = start; this.end = end; }
    }
    get isEmpty() { return this.start.isEqual(this.end); }
    get isSingleLine() { return this.start.line === this.end.line; }
    contains(value) { return value instanceof Range ? this.contains(value.start) && this.contains(value.end) : value instanceof Position && this.start.isBeforeOrEqual(value) && this.end.isAfterOrEqual(value); }
    isEqual(other) { return this.start.isEqual(other.start) && this.end.isEqual(other.end); }
    intersection(other) {
      const start = this.start.isAfter(other.start) ? this.start : other.start;
      const end = this.end.isBefore(other.end) ? this.end : other.end;
      return start.isAfter(end) ? undefined : new Range(start, end);
    }
    union(other) { const start = this.start.isBefore(other.start) ? this.start : other.start; const end = this.end.isAfter(other.end) ? this.end : other.end; return new Range(start, end); }
    with(start, end) { return new Range(start || this.start, end || this.end); }
  }
  class Selection extends Range {
    constructor(anchorLineOrPosition, anchorCharacterOrPosition, activeLine, activeCharacter) {
      let anchor, active;
      if (anchorLineOrPosition instanceof Position && anchorCharacterOrPosition instanceof Position) { anchor = anchorLineOrPosition; active = anchorCharacterOrPosition; }
      else { anchor = new Position(anchorLineOrPosition, anchorCharacterOrPosition); active = new Position(activeLine, activeCharacter); }
      super(anchor, active); this.anchor = anchor; this.active = active;
    }
    get isReversed() { return this.active.isBefore(this.anchor); }
  }
  class Location { constructor(uri, rangeOrPosition) { this.uri = Uri.parse(uri); this.range = rangeOrPosition instanceof Range ? rangeOrPosition : new Range(rangeOrPosition, rangeOrPosition); } }
  class MarkdownString {
    constructor(value = '', supportThemeIcons = false) { this.value = String(value); this.isTrusted = false; this.supportThemeIcons = supportThemeIcons; this.supportHtml = false; this.baseUri = undefined; }
    appendText(value) { this.value += String(value).replace(/[\\`*_{}\[\]()#+.!|>-]/g, '\\$&'); return this; }
    appendMarkdown(value) { this.value += String(value); return this; }
    appendCodeblock(value, language = '') { this.value += `\n\n\`\`\`${language}\n${value}\n\`\`\`\n`; return this; }
    toString() { return this.value; }
  }
  class SnippetString { constructor(value = '') { this.value = String(value); } appendText(value) { this.value += String(value).replace(/[\\$}]/g, '\\$&'); return this; } appendPlaceholder(value, number) { this.value += `\${${number || 1}:${value}}`; return this; } appendTabstop(number) { this.value += `\$${number || ''}`; return this; } appendVariable(name, defaultValue = '') { this.value += `\${${name}:${defaultValue}}`; return this; } }
  class ThemeColor { constructor(id) { this.id = String(id); } }
  class TextEdit { constructor(range, newText) { this.range = range; this.newText = String(newText); } static replace(range, value) { return new TextEdit(range, value); } static insert(position, value) { return new TextEdit(new Range(position, position), value); } static delete(range) { return new TextEdit(range, ''); } }
  class WorkspaceEdit {
    constructor() { this._entries = []; }
    replace(uri, range, value) { this._entries.push({ type: 'edit', uri: Uri.parse(uri), edit: TextEdit.replace(range, value) }); }
    insert(uri, position, value) { this._entries.push({ type: 'edit', uri: Uri.parse(uri), edit: TextEdit.insert(position, value) }); }
    delete(uri, range) { this._entries.push({ type: 'edit', uri: Uri.parse(uri), edit: TextEdit.delete(range) }); }
    createFile(uri, options = {}) { this._entries.push({ type: 'create', uri: Uri.parse(uri), options }); }
    deleteFile(uri, options = {}) { this._entries.push({ type: 'delete', uri: Uri.parse(uri), options }); }
    renameFile(oldUri, newUri, options = {}) { this._entries.push({ type: 'rename', oldUri: Uri.parse(oldUri), newUri: Uri.parse(newUri), options }); }
    get size() { return this._entries.length; }
    entries() { return this._entries.map((e) => [e.uri || e.oldUri, e]); }
    toJSON() { return this._entries.map((e) => ({ ...e, uri: e.uri && e.uri.toJSON(), oldUri: e.oldUri && e.oldUri.toJSON(), newUri: e.newUri && e.newUri.toJSON() })); }
  }
  class Diagnostic {
    constructor(range, message, severity = 0) { this.range = range; this.message = String(message); this.severity = severity; this.source = undefined; this.code = undefined; this.relatedInformation = undefined; this.tags = undefined; }
  }
  class DiagnosticRelatedInformation { constructor(location, message) { this.location = location; this.message = String(message); } }
  class CompletionItem {
    constructor(label, kind) { this.label = label; this.kind = kind; this.detail = undefined; this.documentation = undefined; this.sortText = undefined; this.filterText = undefined; this.insertText = undefined; this.range = undefined; this.command = undefined; this.additionalTextEdits = undefined; this.commitCharacters = undefined; this.preselect = undefined; }
  }
  class CompletionList { constructor(items = [], isIncomplete = false) { this.items = items; this.isIncomplete = !!isIncomplete; } }

  const enums = {
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    DiagnosticTag: { Unnecessary: 1, Deprecated: 2 },
    CompletionItemKind: Object.fromEntries(['Text','Method','Function','Constructor','Field','Variable','Class','Interface','Module','Property','Unit','Value','Enum','Keyword','Snippet','Color','File','Reference','Folder','EnumMember','Constant','Struct','Event','Operator','TypeParameter'].map((v, i) => [v, i])),
    ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3, Four: 4, Five: 5, Six: 6, Seven: 7, Eight: 8, Nine: 9 },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
    ExtensionMode: { Production: 1, Development: 2, Test: 3 },
    FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
    EndOfLine: { LF: 1, CRLF: 2 },
    TextEditorRevealType: { Default: 0, InCenter: 1, InCenterIfOutsideViewport: 2, AtTop: 3 },
    QuickPickItemKind: { Separator: -1, Default: 0 },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    TextDocumentSaveReason: { Manual: 1, AfterDelay: 2, FocusOut: 3 }
  };

  class Memento {
    constructor(initial = {}, persist = noop) { this._data = { ...initial }; this._persist = persist; }
    keys() { return Object.keys(this._data); }
    get(key, defaultValue) { return Object.prototype.hasOwnProperty.call(this._data, key) ? this._data[key] : defaultValue; }
    update(key, value) { if (value === undefined) delete this._data[key]; else this._data[key] = value; return Promise.resolve(this._persist(this._data)); }
    setKeysForSync(keys) { this._syncKeys = [...keys]; }
    toJSON() { return clone(this._data); }
  }

  class OutputChannel {
    constructor(name, host, languageId) { this.name = name; this.languageId = languageId; this._host = host; this._lines = []; this._disposed = false; }
    append(value) { this._write(String(value), false); }
    appendLine(value) { this._write(`${String(value)}\n`, false); }
    clear() { this._lines = []; this._send('clear', {}); }
    replace(value) { this._lines = [String(value)]; this._send('replace', { value: String(value) }); }
    show(preserveFocus) { this._send('show', { preserveFocus: !!preserveFocus }); }
    hide() { this._send('hide', {}); }
    dispose() { this._disposed = true; this._send('dispose', {}); }
    _write(value) { if (this._disposed) return; this._lines.push(value); this._send('append', { value }); }
    _send(action, data) { if (this._host.ui && isFn(this._host.ui.outputChannel)) Promise.resolve(this._host.ui.outputChannel({ name: this.name, action, ...data })).catch(noop); }
  }

  // Canal de registro (createOutputChannel(nombre, { log: true })): trace/debug/info/warn/error y nivel. Lo usan Python, Java y casi todas las extensiones de lenguaje.
  class LogOutputChannel extends OutputChannel {
    constructor(name, host) { super(name, host); this._level = 3; this._levelEmitter = new Emitter(); this.onDidChangeLogLevel = this._levelEmitter.event; }
    get logLevel() { return this._level; }
    _log(level, tag, message, args) {
      if (this._disposed || level < this._level) return;
      const text = message instanceof Error ? (message.stack || message.message) : typeof message === 'string' ? message : (() => { try { return JSON.stringify(message); } catch (_) { return String(message); } })();
      const rest = args.map((a) => (a instanceof Error ? (a.stack || a.message) : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch (_) { return String(a); } })()));
      this._write(`${new Date().toISOString().replace('T', ' ').replace('Z', '')} [${tag}] ${[text, ...rest].join(' ')}\n`);
    }
    trace(message, ...args) { this._log(1, 'trace', message, args); } debug(message, ...args) { this._log(2, 'debug', message, args); } info(message, ...args) { this._log(3, 'info', message, args); }
    warn(message, ...args) { this._log(4, 'warning', message, args); } error(message, ...args) { this._log(5, 'error', message, args); }
    _setLevel(level) { if (level !== this._level) { this._level = level; this._levelEmitter.fire(level); } }
  }

  // ── Pruebas (TestController) y comentarios ──
  // VS Code los define como SÍNCRONOS: la extensión usa el objeto en cuanto lo recibe. Por eso se construyen aquí mismo y avisan al
  // anfitrión por detrás (sin esperarlo ni fallar si el anfitrión no los entiende). Antes devolvían una promesa y toda extensión que
  // los usaba (Python, Java, Go…) se caía al activar.
  const tellHost = (runtime, domain, action, data) => { try { Promise.resolve(runtime._hostCall(domain, 'event', { action, ...data })).catch(noop); } catch (_) {} };
  const msgOf = (m) => { const one = (x) => (x && typeof x === 'object' ? { message: String((x.message && x.message.value) || x.message || ''), expectedOutput: x.expectedOutput, actualOutput: x.actualOutput } : { message: String(x) }); return Array.isArray(m) ? m.map(one) : one(m); };
  class TestTag { constructor(id) { this.id = id; } }
  class TestRunRequest { constructor(include, exclude, profile, continuous, preserveFocus) { this.include = include; this.exclude = exclude; this.profile = profile; this.continuous = continuous; this.preserveFocus = preserveFocus !== false; } }
  class TestItemCollection {
    constructor(owner, notify) { this._m = new Map(); this._owner = owner; this._notify = notify; }
    get size() { return this._m.size; }
    replace(items) { this._m.clear(); for (const i of items || []) this._attach(i); this._notify('items', {}); }
    forEach(cb, thisArg) { for (const [, v] of [...this._m]) cb.call(thisArg, v, this); }
    add(item) { this._attach(item); this._notify('items', {}); }
    delete(id) { if (this._m.delete(id)) this._notify('items', {}); }
    get(id) { return this._m.get(id); }
    _attach(item) { this._m.set(item.id, item); item.parent = this._owner; }
    [Symbol.iterator]() { return this._m.entries(); }
  }
  class TestItem {
    constructor(id, label, uri, notify) { this.id = id; this.label = label; this.uri = uri; this.parent = undefined; this.tags = []; this.canResolveChildren = false; this.busy = false; this.range = undefined; this.description = undefined; this.sortText = undefined; this.error = undefined; this.children = new TestItemCollection(this, notify); }
    toJSON() { return { id: this.id, label: this.label, uri: this.uri && this.uri.toString ? this.uri.toString() : this.uri, tags: this.tags.map((t) => t.id), children: [...this.children._m.keys()], description: this.description, canResolveChildren: this.canResolveChildren, busy: this.busy }; }
  }
  class TestRun {
    constructor(controller, request, name, persist) { this._c = controller; this.request = request; this.name = name; this.isPersisted = persist !== false; this.token = new CancellationTokenSource().token; this._ended = false; this._e = new Emitter(); this.onDidDispose = this._e.event; this._ev('created', undefined); }
    _ev(state, test, extra) { this._c._tell('run', { name: this.name, state, test: test && test.id, ...extra }); }
    enqueued(t) { this._ev('enqueued', t); } started(t) { this._ev('started', t); } skipped(t) { this._ev('skipped', t); } passed(t, duration) { this._ev('passed', t, { duration }); }
    failed(t, message, duration) { this._ev('failed', t, { message: msgOf(message), duration }); } errored(t, message, duration) { this._ev('errored', t, { message: msgOf(message), duration }); }
    appendOutput(output, location, test) { this._ev('output', test, { output: String(output) }); } addCoverage() {}
    end() { if (this._ended) return; this._ended = true; this._ev('ended', undefined); this._e.fire(); }
  }
  class TestController {
    constructor(runtime, id, label, extensionId) { this.id = id; this.label = label; this._rt = runtime; this._ext = extensionId; this.profiles = []; this.refreshHandler = undefined; this.resolveHandler = undefined; this._disposed = false; this.items = new TestItemCollection(undefined, (a, d) => this._tell(a, d)); }
    _tell(action, data) { if (!this._disposed || action === 'dispose') tellHost(this._rt, 'tests', action, { controller: this.id, extensionId: this._ext, ...data }); }
    createRunProfile(label, kind, runHandler, isDefault, tag, supportsContinuousRun) {
      const self = this; const p = { label, kind, runHandler, isDefault: !!isDefault, tag, supportsContinuousRun: !!supportsContinuousRun, configureHandler: undefined, loadDetailedCoverage: undefined, dispose() { const i = self.profiles.indexOf(p); if (i >= 0) self.profiles.splice(i, 1); self._tell('profiles', { profiles: self.profiles.map((x) => x.label) }); } };
      this.profiles.push(p); this._tell('profiles', { profiles: this.profiles.map((x) => x.label) }); return p;
    }
    createTestItem(id, label, uri) { return new TestItem(id, label, uri, (a, d) => this._tell(a, d)); }
    createTestRun(request, name, persist) { return new TestRun(this, request, name, persist); }
    invalidateTestResults() { this._tell('invalidate', {}); }
    /** Para la aplicación: lanza un perfil de ejecución por su nombre sobre los ids indicados (o todo si no se indica ninguno). */
    async run(profileLabel, includeIds) {
      const profile = this.profiles.find((x) => x.label === profileLabel) || this.profiles[0]; if (!profile) throw new CodeIDEError('El controlador no tiene perfiles de ejecución', 'NO_RUN_PROFILE');
      const all = []; const walk = (col) => col.forEach((i) => { all.push(i); walk(i.children); }); walk(this.items);
      const include = includeIds && includeIds.length ? all.filter((i) => includeIds.includes(i.id)) : undefined; const src = new CancellationTokenSource();
      return profile.runHandler(new TestRunRequest(include, undefined, profile), src.token);
    }
    dispose() { this._tell('dispose', {}); this._disposed = true; if (this._rt.testControllers) this._rt.testControllers.delete(this.id); }
  }
  class CommentThread {
    constructor(controller, uri, range, comments) { this._c = controller; this.uri = uri; this.range = range; this.comments = comments || []; this.collapsibleState = 0; this.canReply = true; this.contextValue = undefined; this.label = undefined; this.state = undefined; this.applicability = undefined; controller._tell('thread-created', { uri: String(uri && uri.toString ? uri.toString() : uri) }); }
    dispose() { this._c.threads.delete(this); this._c._tell('thread-disposed', {}); }
  }
  class CommentController {
    constructor(runtime, id, label, extensionId) { this.id = id; this.label = label; this._rt = runtime; this._ext = extensionId; this.options = undefined; this.commentingRangeProvider = undefined; this.reactionHandler = undefined; this.threads = new Set(); }
    _tell(action, data) { tellHost(this._rt, 'comments', action, { controller: this.id, extensionId: this._ext, ...data }); }
    createCommentThread(uri, range, comments) { const t = new CommentThread(this, uri, range, comments); this.threads.add(t); return t; }
    dispose() { for (const t of [...this.threads]) t.dispose(); this._tell('dispose', {}); if (this._rt.commentControllers) this._rt.commentControllers.delete(this.id); }
  }

  class DiagnosticCollection {
    constructor(name, host) { this.name = name; this._host = host; this._items = new Map(); this._disposed = false; }
    set(uri, diagnostics) { this._items.set(Uri.parse(uri).toString(), asArray(diagnostics)); this._publish(); }
    delete(uri) { this._items.delete(Uri.parse(uri).toString()); this._publish(); }
    clear() { this._items.clear(); this._publish(); }
    forEach(callback, thisArg) { for (const [key, value] of this._items) callback.call(thisArg, Uri.parse(key), value, this); }
    get(uri) { return this._items.get(Uri.parse(uri).toString()); }
    has(uri) { return this._items.has(Uri.parse(uri).toString()); }
    dispose() { this._disposed = true; this.clear(); }
    _publish() { if (!this._disposed && this._host.languages && isFn(this._host.languages.publishDiagnostics)) Promise.resolve(this._host.languages.publishDiagnostics({ name: this.name, entries: [...this._items.entries()] })).catch(noop); }
  }

  class QuickInputController {
    constructor(runtime, kind) {
      this.runtime = runtime; this.kind = kind; this.id = `quick-input-${runtime.currentExtensionId()}-${++runtime._providerCounter}`;
      this._state = { title: '', step: undefined, totalSteps: undefined, placeholder: '', buttons: [], enabled: true, busy: false, ignoreFocusOut: false, matchOnDescription: false, matchOnDetail: false, canSelectMany: false, keepScrollPosition: false, value: '', prompt: '', validationMessage: undefined, password: false, valueSelection: undefined, items: [], activeItems: [], selectedItems: [] };
      this._emitters = new Map(); this.visible = false; runtime.quickInputs.set(this.id, this);
      for (const event of this._eventsForKind()) this[`on${event[0].toUpperCase()}${event.slice(1)}`] = this._emitter(event).event;
      for (const key of Object.keys(this._state)) Object.defineProperty(this, key, { enumerable: true, configurable: false, get: () => this._state[key], set: (value) => { this._state[key] = value; this._sync(); } });
    }
    _eventsForKind() { return this.kind === 'quickPick' ? ['didAccept','didHide','didChangeValue','didChangeActive','didChangeSelection','didTriggerButton','didTriggerItemButton'] : ['didAccept','didHide','didChangeValue','didTriggerButton']; }
    _emitter(name) { if (!this._emitters.has(name)) this._emitters.set(name, new Emitter()); return this._emitters.get(name); }
    _snapshot() { return { id: this.id, kind: this.kind, ...clone(this._state), mobilePresentation: this.kind === 'quickPick' ? 'searchable-multi-select-sheet' : 'touch-input-sheet' }; }
    _sync() { if (this.visible) Promise.resolve(this.runtime._hostCall('ui', 'updateQuickInput', this._snapshot())).catch(noop); }
    show() { this.visible = true; return this.runtime._hostCall('ui', 'showQuickInput', this._snapshot()); }
    hide() { this.visible = false; return this.runtime._hostCall('ui', 'hideQuickInput', { id: this.id }); }
    dispose() { this.visible = false; this.runtime.quickInputs.delete(this.id); for (const e of this._emitters.values()) e.dispose(); return this.runtime._hostCall('ui', 'disposeQuickInput', { id: this.id }); }
    _receive(event, payload) {
      const map = { accept: 'didAccept', hide: 'didHide', changeValue: 'didChangeValue', changeActive: 'didChangeActive', changeSelection: 'didChangeSelection', triggerButton: 'didTriggerButton', triggerItemButton: 'didTriggerItemButton' };
      const name = map[event]; if (!name) return false;
      if (event === 'changeValue') this._state.value = payload && payload.value !== undefined ? payload.value : '';
      if (event === 'changeActive') this._state.activeItems = asArray(payload && payload.items);
      if (event === 'changeSelection') this._state.selectedItems = asArray(payload && payload.items);
      if (event === 'hide') this.visible = false;
      this._emitter(name).fire(payload && payload.value !== undefined && event === 'changeValue' ? payload.value : payload);
      return true;
    }
  }

  class MobileLayoutTranslator {
    constructor(options = {}) { this.options = { compactBreakpoint: 620, tabletBreakpoint: 900, ...options }; }
    classify(device = {}) {
      const width = Number(device.width || device.viewportWidth || 800);
      const height = Number(device.height || device.viewportHeight || 600);
      const orientation = device.orientation || (width >= height ? 'landscape' : 'portrait');
      const kind = width < this.options.compactBreakpoint ? 'phone' : width < this.options.tabletBreakpoint ? 'small-tablet' : 'tablet';
      return { kind, width, height, orientation, compact: kind === 'phone', touch: device.touch !== false };
    }
    translateContributions(contributes = {}, device = {}) {
      const profile = this.classify(device); const out = { profile, surfaces: [], navigation: [], commandGroups: [], menus: {}, themes: [], custom: {} };
      const add = (surface, source, entries) => { if (entries && (Array.isArray(entries) ? entries.length : Object.keys(entries).length)) out.surfaces.push({ surface, source, entries: clone(entries) }); };
      if (contributes.commands) out.commandGroups.push(...asArray(contributes.commands).map((c) => ({ id: c.command, title: c.title, category: c.category || 'Extensions', icon: c.icon, source: 'contributes.commands', presentation: profile.compact ? 'command-palette' : 'command-palette-and-toolbar' })));
      if (contributes.viewsContainers) add('navigation-containers', 'contributes.viewsContainers', contributes.viewsContainers);
      if (contributes.views) {
        for (const [container, views] of Object.entries(contributes.views)) {
          out.navigation.push({ id: container, label: container, presentation: profile.compact ? 'drawer-section' : 'side-panel-section' });
          add('tree-or-webview-view', `contributes.views.${container}`, asArray(views).map((v) => ({ ...v, mobilePresentation: profile.compact ? 'full-screen-route' : 'resizable-panel' })));
        }
      }
      if (contributes.menus) {
        for (const [menu, entries] of Object.entries(contributes.menus)) {
          const target = /editor\/context|explorer\/context|terminal\/context/.test(menu) ? 'touch-context-sheet' : /commandPalette/.test(menu) ? 'command-palette' : /title/.test(menu) ? 'panel-toolbar' : 'overflow-menu';
          out.menus[menu] = { target, entries: clone(entries) };
        }
      }
      if (contributes.keybindings) add('hardware-keyboard-and-shortcuts', 'contributes.keybindings', contributes.keybindings.map((k) => ({ ...k, mobileFallback: 'shortcut-action' })));
      if (contributes.themes) out.themes.push(...asArray(contributes.themes).map((x) => ({ ...x, kind: 'color-theme' })));
      if (contributes.iconThemes) out.themes.push(...asArray(contributes.iconThemes).map((x) => ({ ...x, kind: 'file-icon-theme' })));
      if (contributes.productIconThemes) out.themes.push(...asArray(contributes.productIconThemes).map((x) => ({ ...x, kind: 'product-icon-theme' })));
      const contributionSurfaces = {
        authentication: 'accounts-and-authentication', breakpoints: 'debug-breakpoint-settings', chatAgents: 'mobile-agent-picker',
        chatInstructions: 'chat-instructions-library', chatPromptFiles: 'chat-prompt-library', chatSkills: 'agent-skills-library',
        colors: 'theme-color-registry', configuration: 'mobile-settings-editor', configurationDefaults: 'settings-defaults',
        customEditors: 'adaptive-custom-editor-tabs', debuggers: 'debug-adapter-registry', grammars: 'language-grammar-registry',
        icons: 'extension-icon-registry', jsonValidation: 'json-schema-validation', languages: 'language-support-registry',
        languageModelChatProviders: 'model-provider-selector', languageModelTools: 'agent-tool-registry', localizations: 'locale-selector',
        mcpServerDefinitionProviders: 'mcp-server-manager', notebookRenderer: 'notebook-renderer-registry', notebooks: 'notebook-editor-tabs',
        problemMatchers: 'diagnostics-problem-matchers', problemPatterns: 'diagnostics-patterns', resourceLabelFormatters: 'resource-label-formatting',
        semanticTokenModifiers: 'semantic-highlighting', semanticTokenScopes: 'semantic-highlighting', semanticTokenTypes: 'semantic-highlighting',
        snippets: 'snippet-insert-menu', submenus: 'nested-touch-menus', taskDefinitions: 'mobile-task-runner', terminal: 'terminal-profile-selector',
        timeline: 'timeline-panel', typescriptServerPlugins: 'typescript-language-service-plugins', viewsWelcome: 'mobile-empty-state-actions',
        walkthroughs: 'mobile-guided-walkthroughs'
      };
      for (const [key, surface] of Object.entries(contributionSurfaces)) {
        if (contributes[key] != null) add(surface, `contributes.${key}`, contributes[key]);
      }
      for (const [key, value] of Object.entries(contributes)) {
        if (CONTRIBUTION_POINTS.includes(key) || ['commands','views','viewsContainers','menus','keybindings','themes','iconThemes','productIconThemes'].includes(key)) continue;
        if (value != null) out.custom[key] = clone(value);
      }
      if (profile.compact) {
        out.layout = { activityBar: 'bottom-navigation-or-overflow', sidebar: 'slide-in-drawer', panel: 'bottom-sheet', editorGroups: 'tabbed-single-pane', statusBar: 'compact-status-strip', commandPalette: 'full-screen-search', contextMenu: 'bottom-sheet', webview: 'full-screen-or-sheet' };
      } else if (profile.kind === 'small-tablet') {
        out.layout = { activityBar: 'collapsible-rail', sidebar: 'slide-in-or-persistent', panel: 'resizable-bottom-sheet', editorGroups: 'adaptive-split', statusBar: 'compact-status-strip', commandPalette: 'centered-dialog', contextMenu: 'anchored-touch-menu', webview: 'resizable-panel' };
      } else {
        out.layout = { activityBar: 'persistent-rail', sidebar: 'persistent-panel', panel: 'resizable-bottom-panel', editorGroups: 'multi-column-split', statusBar: 'full-status-bar', commandPalette: 'centered-dialog', contextMenu: 'anchored-touch-menu', webview: 'resizable-panel' };
      }
      return out;
    }
    translateInteraction(kind, payload = {}, device = {}) {
      const p = this.classify(device);
      const map = {
        hover: p.touch ? 'tap-or-long-press-help' : 'hover-tooltip',
        rightClick: p.touch ? 'long-press-context-menu' : 'context-menu',
        dragDrop: p.touch ? 'press-hold-drag-or-move-action' : 'drag-drop',
        keyboardShortcut: p.touch ? 'hardware-shortcut-or-command-action' : 'keyboard-shortcut',
        splitEditor: p.compact ? 'switchable-editor-tabs' : 'adaptive-split-editor',
        sidebar: p.compact ? 'navigation-drawer' : 'side-panel',
        bottomPanel: p.compact ? 'expandable-bottom-sheet' : 'resizable-bottom-panel'
      };
      return { original: kind, translated: map[kind] || 'mobile-adapted-action', payload: clone(payload), profile: p };
    }
  }

  const CONTRIBUTION_POINTS = [
    'authentication','breakpoints','chatAgents','chatInstructions','chatPromptFiles','chatSkills','colors','commands',
    'configuration','configurationDefaults','customEditors','debuggers','grammars','icons','iconThemes','jsonValidation',
    'keybindings','languages','languageModelChatProviders','languageModelTools','localizations','mcpServerDefinitionProviders',
    'menus','notebookRenderer','notebooks','problemMatchers','problemPatterns','productIconThemes','resourceLabelFormatters',
    'semanticTokenModifiers','semanticTokenScopes','semanticTokenTypes','snippets','submenus','taskDefinitions','terminal',
    'themes','typescriptServerPlugins','views','viewsContainers','viewsWelcome','walkthroughs'
  ];
  const API_CAPABILITIES = {
    'commands.registerCommand': 'supported', 'commands.executeCommand': 'supported', 'workspace.fs': 'adapter-required',
    'workspace.openTextDocument': 'adapter-required', 'workspace.applyEdit': 'adapter-required', 'window.showMessage': 'adapter-required',
    'window.showQuickPick': 'adapter-required', 'window.showInputBox': 'adapter-required', 'window.createTerminal': 'adapter-required',
    'window.createWebviewPanel': 'adapter-required', 'window.createTreeView': 'adapter-required', 'window.createQuickPick': 'adapter-required', 'languages.providers': 'supported-with-host-registration',
    'tasks.executeTask': 'adapter-required', 'debug.startDebugging': 'adapter-required', 'env.clipboard': 'adapter-required',
    'browser.extensionHost': 'optional-separate-runtime', 'native.desktop.dom': 'unsupported-by-design',
    'native.os.windowing': 'unsupported-by-design', 'native.desktop.menuBar': 'mobile-translated', 'hover': 'mobile-translated',
    'dragAndDrop': 'mobile-translated', 'multiEditorGroups': 'mobile-translated'
  };

  function safeName(value) { return String(value || '').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 120) || 'extension'; }
  function normalizeError(error) { return { name: error && error.name || 'Error', message: error && error.message || String(error), code: error && error.code }; }
  function pathInside(parent, child) {
    const path = pathModule(); const rel = path.relative(path.resolve(parent), path.resolve(child));
    return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
  }

  class ExtensionRuntime {
    constructor(options = {}) {
      this.options = { appName: 'CodeIDE Engine', appVersion: VERSION, vscodeVersion: 'not-pinned-yet', storagePath: './.codeide-mobile', activationTimeout: 30000, isolation: 'vm', syncTimeout: 5000, allowInProcess: false, ...options };
      if (this.options.isolation !== 'vm' && this.options.isolation !== 'process') throw new CodeIDEError("options.isolation must be 'vm' or 'process'", 'BAD_OPTION');
      if (this.options.isolation === 'process' && this.options.allowInProcess !== true) throw new CodeIDEError("isolation 'process' runs extensions with the full privileges of this Node process; set allowInProcess: true only for fully trusted extensions", 'IN_PROCESS_NOT_ALLOWED');
      this.host = options.host || {};
      this.availableHosts = { node: !!nodeRequire, web: !!(this.host.browserExtensions && isFn(this.host.browserExtensions.activate)), ...(options.availableHosts || {}) };
      this.extensions = new Map(); this.commandHandlers = new Map(); this.providers = new Map();
      this._providerCounter = 0; this._activationEmitter = new Emitter(); this._started = false;
      this._eventEmitters = new Map(); this.quickInputs = new Map(); this.webviewPanels = new Map();
      this._als = null;
      try { const { AsyncLocalStorage } = require('async_hooks'); this._als = new AsyncLocalStorage(); } catch (_) {}
      this.layoutTranslator = new MobileLayoutTranslator(options.layout);
      this.api = this._createApi();
      installApiCompletions(this.api, this);
      if (this.options.isolation === 'vm' && this.options.hardenHostRealm !== false) hardenHostRealm();
      this._removeVscodeHook = this.options.isolation === 'process' ? installVscodeModuleHook(this.api) : () => {};
    }

    // Host hooks: the login layer (Google/GitHub/...) and the debugger layer call these.
    fireAuthSessionsChanged(providerId) { this._eventEmitter('authentication.onDidChangeSessions').fire({ provider: { id: String(providerId), label: String(providerId) } }); }
    setActiveDebugSession(session) { this._activeDebugSession = session || undefined; this._eventEmitter('debug.onDidChangeActiveDebugSession').fire(this._activeDebugSession); }
    currentExtensionId() { return this._als && this._als.getStore() || '__codeide__'; }
    _eventEmitter(name) { if (!this._eventEmitters.has(name)) this._eventEmitters.set(name, new Emitter()); return this._eventEmitters.get(name); }
    // The host (your screen) reports what happens inside a web panel: 'message' (the panel sent something), 'closed' (user closed it),
    // 'visible' ({ visible, active }). Returns false when the panel no longer exists.
    handleWebviewEvent(id, event, payload) {
      const w = this.webviewPanels.get(id); if (!w) return false;
      if (event === 'message') { w.webview._receive(payload); return true; }
      if (event === 'closed') { this.webviewPanels.delete(id); w.closedByHost(); return true; }
      if (event === 'visible') { w.panel.visible = !!(payload && payload.visible); w.panel.active = !!(payload && payload.active); return true; }
      return false;
    }
    handleQuickInputEvent(id, event, payload) { const input = this.quickInputs.get(id); return input ? input._receive(event, payload) : false; }
    bind(fn, extensionId = this.currentExtensionId()) {
      if (!isFn(fn)) return fn;
      return (...args) => this._als ? this._als.run(extensionId, () => fn(...args)) : fn(...args);
    }
    async withExtension(id, fn) { return this._als ? this._als.run(id, fn) : fn(); }
    async _hostCall(domain, method, ...args) {
      const adapter = this.host[domain];
      if (adapter && isFn(adapter[method])) return adapter[method](...args);
      if (this.host.rpc && isFn(this.host.rpc.request)) return this.host.rpc.request(`${domain}.${method}`, args.length === 1 ? args[0] : args);
      throw new CapabilityUnavailableError(`${domain}.${method}`);
    }
    async _permission(permission, details = {}) {
      const id = details.extensionId || this.currentExtensionId();
      const ext = id && this.extensions.get(id);
      // A missing broker is never an approval. The legacy trustAllExtensions
      // option is intentionally not a production bypass.
      if (!this.host.permissions || !isFn(this.host.permissions.request)) {
        throw new PermissionDeniedError(permission, 'a Permission Broker is required; no permission is granted implicitly');
      }
      if (!ext || !/^[a-f0-9]{64}$/i.test(String(ext.sha256 || ''))) {
        throw new PermissionDeniedError(permission, 'the installed package identity (SHA-256) is unavailable');
      }
      const request = {
        ...details,
        permission,
        extensionId: id,
        packageSha256: String(ext.sha256).toLowerCase(),
        version: String(ext.manifest && ext.manifest.version || ''),
        publisher: String(ext.manifest && ext.manifest.publisher || '')
      };
      const allowed = await this.host.permissions.request(request);
      if (!allowed) throw new PermissionDeniedError(permission, 'the user or host declined the request');
      return true;
    }

    _createApi() {
      const runtime = this;
      const api = {};
      const register = (type, id, handler, metadata = {}) => {
        const key = `${type}:${id}:${runtime.currentExtensionId()}:${++runtime._providerCounter}`;
        const owner = runtime.currentExtensionId();
        runtime.providers.set(key, { key, type, id, owner, handler: runtime.bind(handler, owner), metadata });
        return new Disposable(() => runtime.providers.delete(key));
      };
      runtime._registerProvider = register;
      const ui = (method, payload) => runtime._hostCall('ui', method, payload);

      api.version = VERSION;
      api.__codeide = { version: VERSION, target: API_COMPATIBILITY_TARGET, runtime, registerProvider: register };
      Object.assign(api, enums);
      Object.assign(api, { Uri, Position, Range, Selection, Location, MarkdownString, SnippetString, ThemeColor, TextEdit, WorkspaceEdit, Diagnostic, DiagnosticRelatedInformation, CompletionItem, CompletionList, CancellationTokenSource, Disposable, EventEmitter: Emitter });

      api.commands = {
        registerCommand(command, callback, thisArg) {
          if (!command || !isFn(callback)) throw new TypeError('registerCommand requires a command id and callback');
          const owner = runtime.currentExtensionId(); const bound = runtime.bind(thisArg ? callback.bind(thisArg) : callback, owner);
          const previous = runtime.commandHandlers.get(command);
          runtime.commandHandlers.set(command, { handler: bound, owner });
          return new Disposable(() => { const current = runtime.commandHandlers.get(command); if (current && current.owner === owner) runtime.commandHandlers.delete(command); if (previous && !runtime.commandHandlers.has(command)) runtime.commandHandlers.set(command, previous); });
        },
        registerTextEditorCommand(command, callback, thisArg) { return this.registerCommand(command, (...args) => callback.call(thisArg, runtime._activeEditor, ...args)); },
        async executeCommand(command, ...args) {
          const local = runtime.commandHandlers.get(command);
          if (local) return local.handler(...args);
          return runtime._hostCall('commands', 'executeCommand', { command, args, extensionId: runtime.currentExtensionId() });
        },
        getCommands() { return Promise.resolve([...runtime.commandHandlers.keys()]); }
      };

      const fsOps = ['stat','readDirectory','createDirectory','readFile','writeFile','delete','rename','copy'];
      const workspaceFs = {};
      for (const op of fsOps) workspaceFs[op] = (...args) => runtime._hostCall('fs', op, ...args.map((x) => x instanceof Uri ? x.toJSON() : x));
      workspaceFs.isWritableFileSystem = (scheme) => runtime.host.fs && isFn(runtime.host.fs.isWritableFileSystem) ? runtime.host.fs.isWritableFileSystem(scheme) : undefined;
      api.workspace = {
        fs: workspaceFs,
        workspaceFolders: [],
        textDocuments: [],
        name: undefined,
        rootPath: undefined,
        getWorkspaceFolder(uri) { const u = Uri.parse(uri); return this.workspaceFolders.find((f) => u.toString().startsWith(f.uri.toString())); },
        asRelativePath(pathOrUri, includeWorkspaceFolder = false) { const p = pathOrUri instanceof Uri ? pathOrUri.fsPath : String(pathOrUri); const root = this.workspaceFolders[0] && this.workspaceFolders[0].uri.fsPath; if (!root) return p; const rel = pathModule().relative(root, p); return includeWorkspaceFolder ? `${this.workspaceFolders[0].name}/${rel}` : rel; },
        getConfiguration(section, scope) { return runtime._configuration(section, scope); },
        async openTextDocument(uriOrOptions, language) { return runtime._hostCall('workspace', 'openTextDocument', { uri: uriOrOptions instanceof Uri ? uriOrOptions.toJSON() : uriOrOptions, language }); },
        async saveAll(includeUntitled = false) { return runtime._hostCall('workspace', 'saveAll', { includeUntitled }); },
        async applyEdit(edit) { return runtime._hostCall('workspace', 'applyEdit', edit.toJSON ? edit.toJSON() : edit); },
        createFileSystemWatcher(glob, ignoreCreate, ignoreChange, ignoreDelete) { return runtime._hostCall('workspace', 'createFileSystemWatcher', { glob, ignoreCreate, ignoreChange, ignoreDelete }); },
        registerTextDocumentContentProvider(scheme, provider) { return register('textDocumentContentProvider', scheme, provider); },
        registerFileSystemProvider(scheme, provider, options) { return register('fileSystemProvider', scheme, provider, options); },
        registerTimelineProvider(scheme, provider) { return register('timelineProvider', scheme, provider); },
        registerWorkspaceSymbolProvider(provider) { return register('workspaceSymbolProvider', 'workspace-symbols', provider); },
        onDidOpenTextDocument: runtime._eventEmitter('workspace.onDidOpenTextDocument').event,
        onDidCloseTextDocument: runtime._eventEmitter('workspace.onDidCloseTextDocument').event,
        onDidChangeTextDocument: runtime._eventEmitter('workspace.onDidChangeTextDocument').event,
        onDidSaveTextDocument: runtime._eventEmitter('workspace.onDidSaveTextDocument').event,
        onDidChangeWorkspaceFolders: runtime._eventEmitter('workspace.onDidChangeWorkspaceFolders').event,
        onDidChangeConfiguration: runtime._eventEmitter('workspace.onDidChangeConfiguration').event,
        onWillSaveTextDocument: runtime._eventEmitter('workspace.onWillSaveTextDocument').event
      };

      api.window = {
        get activeTextEditor() { return runtime._activeEditor; },
        get visibleTextEditors() { return runtime._visibleEditors || []; },
        get activeTerminal() { return runtime._activeTerminal; },
        get terminals() { return runtime._terminals || []; },
        get state() { return { focused: true }; },
        tabGroups: { get all() { return runtime._tabGroups || []; }, get activeTabGroup() { return runtime._activeTabGroup || { isActive: true, viewColumn: enums.ViewColumn.Active, tabs: [] }; }, close: (tabs, preserveFocus) => runtime._hostCall('ui', 'closeTabs', { tabs, preserveFocus }), onDidChangeTabs: runtime._eventEmitter('window.tabGroups.onDidChangeTabs').event, onDidChangeTabGroups: runtime._eventEmitter('window.tabGroups.onDidChangeTabGroups').event },
        async showInformationMessage(message, ...items) { return ui('showMessage', { type: 'info', message, items, modal: false }); },
        async showWarningMessage(message, ...items) { return ui('showMessage', { type: 'warning', message, items, modal: false }); },
        async showErrorMessage(message, ...items) { return ui('showMessage', { type: 'error', message, items, modal: false }); },
        async showQuickPick(items, options = {}, token) { return ui('showQuickPick', { items: clone(items), options, cancellationRequested: !!(token && token.isCancellationRequested), mobilePresentation: 'searchable-list-sheet' }); },
        async showInputBox(options = {}, token) { return ui('showInputBox', { options, cancellationRequested: !!(token && token.isCancellationRequested), mobilePresentation: 'touch-input-sheet' }); },
        createQuickPick() { return new QuickInputController(runtime, 'quickPick'); },
        createInputBox() { return new QuickInputController(runtime, 'inputBox'); },
        async showOpenDialog(options = {}) { return runtime._hostCall('ui', 'showOpenDialog', options); },
        async showSaveDialog(options = {}) { return runtime._hostCall('ui', 'showSaveDialog', options); },
        async showTextDocument(documentOrUri, options = {}, viewColumn) { return runtime._hostCall('ui', 'showTextDocument', { document: documentOrUri instanceof Uri ? documentOrUri.toJSON() : documentOrUri, options, viewColumn }); },
        createOutputChannel(name, options) { if (options && typeof options === 'object' && options.log) return new LogOutputChannel(name, runtime.host); return new OutputChannel(name, runtime.host, options); },
        createStatusBarItem(alignment = enums.StatusBarAlignment.Left, priority = 0) { return runtime._createStatusBarItem(alignment, priority); },
        createTerminal(options = {}) { return runtime._createTerminal(options); },
        async withProgress(options, task) { const progress = { report: (value) => ui('reportProgress', { options, value }) }; return task(progress, CancellationToken.None); },
        createWebviewPanel(viewType, title, showOptions, options = {}) { return runtime._createWebviewPanel(viewType, title, showOptions, options); },
        registerWebviewViewProvider(viewId, provider, options) { return register('webviewView', viewId, provider, options); },
        registerTreeDataProvider(viewId, provider) { return register('treeDataProvider', viewId, provider); },
        createTreeView(viewId, options) { return runtime._createTreeView(viewId, options); },
        registerCustomEditorProvider(viewType, provider, options) { return register('customEditorProvider', viewType, provider, options); },
        registerWebviewPanelSerializer(viewType, serializer) { return register('webviewPanelSerializer', viewType, serializer); },
        registerFileDecorationProvider(provider) { return register('fileDecorationProvider', 'file-decoration', provider); },
        registerUriHandler(handler) { return register('uriHandler', 'uri', handler); },
        registerTerminalLinkProvider(provider) { return register('terminalLinkProvider', 'terminal-link', provider); },
        registerTerminalProfileProvider(id, provider) { return register('terminalProfileProvider', id, provider); },
        createTextEditorDecorationType(options) { return runtime._createDecorationType(options); },
        setStatusBarMessage(text, timeout) { return runtime._hostCall('ui', 'setStatusBarMessage', { text, timeout }); },
        onDidChangeActiveTextEditor: runtime._eventEmitter('window.onDidChangeActiveTextEditor').event,
        onDidChangeVisibleTextEditors: runtime._eventEmitter('window.onDidChangeVisibleTextEditors').event,
        onDidChangeTextEditorSelection: runtime._eventEmitter('window.onDidChangeTextEditorSelection').event,
        onDidChangeTextEditorVisibleRanges: runtime._eventEmitter('window.onDidChangeTextEditorVisibleRanges').event,
        onDidChangeActiveTerminal: runtime._eventEmitter('window.onDidChangeActiveTerminal').event,
        onDidOpenTerminal: runtime._eventEmitter('window.onDidOpenTerminal').event,
        onDidCloseTerminal: runtime._eventEmitter('window.onDidCloseTerminal').event
      };

      api.languages = {
        createDiagnosticCollection(name) { const c = new DiagnosticCollection(name, runtime.host); (runtime._diagCollections = runtime._diagCollections || new Set()).add(c); return c; },
        getDiagnostics(resource) { const all = []; for (const c of runtime._diagCollections || []) c.forEach((u, d) => { all.push([u, d]); }); if (resource === undefined) return all; const key = Uri.parse(resource).toString(); return all.filter(([u]) => u.toString() === key).flatMap(([, d]) => d); },
        registerCompletionItemProvider(selector, provider, ...triggerCharacters) { return register('completion', `completion-${runtime._providerCounter + 1}`, provider, { selector, triggerCharacters }); },
        registerHoverProvider(selector, provider) { return register('hover', `hover-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerDefinitionProvider(selector, provider) { return register('definition', `definition-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerDeclarationProvider(selector, provider) { return register('declaration', `declaration-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerTypeDefinitionProvider(selector, provider) { return register('typeDefinition', `type-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerImplementationProvider(selector, provider) { return register('implementation', `implementation-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerReferenceProvider(selector, provider) { return register('references', `references-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerDocumentSymbolProvider(selector, provider) { return register('documentSymbols', `symbols-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerCodeActionsProvider(selector, provider, metadata) { return register('codeActions', `code-actions-${runtime._providerCounter + 1}`, provider, { selector, metadata }); },
        registerCodeLensProvider(selector, provider) { return register('codeLens', `code-lens-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerDocumentFormattingEditProvider(selector, provider) { return register('formatDocument', `format-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerDocumentRangeFormattingEditProvider(selector, provider) { return register('formatRange', `format-range-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerDocumentHighlightProvider(selector, provider) { return register('highlights', `highlights-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerDocumentLinkProvider(selector, provider) { return register('documentLinks', `links-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerColorProvider(selector, provider) { return register('colors', `colors-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerRenameProvider(selector, provider) { return register('rename', `rename-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerSignatureHelpProvider(selector, provider, ...triggers) { return register('signatureHelp', `signature-${runtime._providerCounter + 1}`, provider, { selector, triggers }); },
        registerFoldingRangeProvider(selector, provider) { return register('folding', `folding-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerSelectionRangeProvider(selector, provider) { return register('selectionRanges', `selection-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerCallHierarchyProvider(selector, provider) { return register('callHierarchy', `call-hierarchy-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerTypeHierarchyProvider(selector, provider) { return register('typeHierarchy', `type-hierarchy-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerInlineCompletionItemProvider(selector, provider) { return register('inlineCompletion', `inline-completion-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerInlayHintsProvider(selector, provider) { return register('inlayHints', `inlay-hints-${runtime._providerCounter + 1}`, provider, { selector }); },
        registerDocumentSemanticTokensProvider(selector, provider, legend) { return register('semanticTokens', `semantic-tokens-${runtime._providerCounter + 1}`, provider, { selector, legend }); },
        registerDocumentRangeSemanticTokensProvider(selector, provider, legend) { return register('rangeSemanticTokens', `range-semantic-tokens-${runtime._providerCounter + 1}`, provider, { selector, legend }); },
        registerEvaluatableExpressionProvider(selector, provider) { return register('evaluatableExpression', `eval-expression-${runtime._providerCounter + 1}`, provider, { selector }); },
        setLanguageConfiguration(language, configuration) { return register('languageConfiguration', language, configuration); },
        getLanguages() { return runtime._hostCall('languages', 'getLanguages'); },
        onDidChangeDiagnostics: runtime._eventEmitter('languages.onDidChangeDiagnostics').event
      };

      api.env = {
        get appName() { return runtime.options.appName; },
        get appRoot() { return runtime.options.appRoot || ''; },
        get language() { return runtime.options.language || 'en'; },
        get machineId() { return runtime.options.machineId || 'codeide-device'; },
        get sessionId() { return runtime.options.sessionId || 'codeide-session'; },
        get shell() { return runtime.options.shell || 'bash'; },
        get uiKind() { return 1; },
        get uriScheme() { return 'codeide'; },
        async openExternal(uri) { return runtime._hostCall('env', 'openExternal', Uri.parse(uri).toJSON()); },
        clipboard: {
          readText() { return runtime._hostCall('env', 'clipboardReadText'); },
          writeText(text) { return runtime._hostCall('env', 'clipboardWriteText', String(text)); }
        },
        asExternalUri(uri) { return runtime._hostCall('env', 'asExternalUri', Uri.parse(uri).toJSON()); },
        getTelemetryEnabled() { return false; }
      };

      api.extensions = {
        all: [],
        getExtension(id) { return runtime._getExtension(id); },
        onDidChange: runtime._eventEmitter('extensions.onDidChange').event
      };

      api.tasks = {
        async executeTask(task) { return runtime._hostCall('tasks', 'executeTask', task); },
        fetchTasks(filter) { return runtime._hostCall('tasks', 'fetchTasks', filter); },
        registerTaskProvider(type, provider) { return register('taskProvider', type, provider); },
        onDidStartTask: runtime._eventEmitter('tasks.onDidStartTask').event,
        onDidEndTask: runtime._eventEmitter('tasks.onDidEndTask').event,
        onDidChangeTaskState: runtime._eventEmitter('tasks.onDidChangeTaskState').event
      };
      api.debug = {
        async startDebugging(folder, configuration, options) { return runtime._hostCall('debug', 'startDebugging', { folder, configuration, options }); },
        stopDebugging(session) { return runtime._hostCall('debug', 'stopDebugging', session); },
        addBreakpoints(breakpoints) { return runtime._hostCall('debug', 'addBreakpoints', breakpoints); },
        removeBreakpoints(breakpoints) { return runtime._hostCall('debug', 'removeBreakpoints', breakpoints); },
        registerDebugConfigurationProvider(type, provider, triggerKind) { return register('debugConfigurationProvider', type, provider, { triggerKind }); },
        registerDebugAdapterDescriptorFactory(type, factory) { return register('debugAdapterFactory', type, factory); },
        registerDebugAdapterTrackerFactory(type, factory) { return register('debugAdapterTrackerFactory', type, factory); },
        onDidStartDebugSession: runtime._eventEmitter('debug.onDidStartDebugSession').event,
        onDidTerminateDebugSession: runtime._eventEmitter('debug.onDidTerminateDebugSession').event,
        onDidChangeBreakpoints: runtime._eventEmitter('debug.onDidChangeBreakpoints').event,
        onDidChangeActiveDebugSession: runtime._eventEmitter('debug.onDidChangeActiveDebugSession').event,
        get activeDebugSession() { return runtime._activeDebugSession; },
        get breakpoints() { return runtime._breakpoints || []; }
      };
      api.scm = { createSourceControl(id, label, rootUri) { return runtime._hostCall('scm', 'createSourceControl', { id, label, rootUri: rootUri && Uri.parse(rootUri).toJSON() }); } };
      api.authentication = { onDidChangeSessions: runtime._eventEmitter('authentication.onDidChangeSessions').event, getSession(...args) { return runtime._hostCall('authentication', 'getSession', args); }, getAccounts(providerId) { return runtime._hostCall('authentication', 'getAccounts', { providerId }); }, registerAuthenticationProvider(id, label, provider, options) { return register('authenticationProvider', id, provider, { label, options }); } };
      api.notebooks = { createNotebookController(id, label, viewType, handler) { return runtime._hostCall('notebooks', 'createNotebookController', { id, label, viewType, handlerId: register('notebookController', id, handler).key }); }, registerNotebookSerializer(type, serializer, options) { return register('notebookSerializer', type, serializer, options); } };
      api.chat = {
        createChatParticipant(id, handler) {
          if (!isFn(handler)) throw new TypeError('createChatParticipant requires a request handler');
          const owner = runtime.currentExtensionId(); const feedback = new Emitter();
          const participant = { id, requestHandler: runtime.bind(handler, owner), onDidReceiveFeedback: feedback.event, followupProvider: undefined, iconPath: undefined,
            dispose() { disposable.dispose(); feedback.dispose(); } };
          const disposable = register('chatParticipant', id, participant);
          Promise.resolve(runtime._hostCall('chat', 'registerParticipant', { id, owner, mobilePresentation: 'chat-panel-participant' })).catch(noop);
          return participant;
        }
      };
      api.lm = {
        get tools() { return [...runtime.providers.values()].filter((p) => p.type === 'languageModelTool').map((p) => p.metadata.information); },
        registerTool(name, tool) { return register('languageModelTool', name, tool, { information: { name, description: tool.description || '', inputSchema: tool.inputSchema || {}, tags: tool.tags || [] } }); },
        registerLanguageModelChatProvider(vendor, provider) { return register('languageModelChatProvider', vendor, provider); },
        registerMcpServerDefinitionProvider(id, provider) { return register('mcpServerDefinitionProvider', id, provider); },
        selectChatModels(selector) { return runtime._hostCall('lm', 'selectChatModels', selector || {}); },
        invokeTool(name, options, token) {
          const found = [...runtime.providers.values()].find((p) => p.type === 'languageModelTool' && p.id === name);
          if (!found) return Promise.reject(new CodeIDEError(`Language model tool not found: ${name}`, 'TOOL_NOT_FOUND'));
          const invoke = found.handler && found.handler.invoke;
          if (!isFn(invoke)) return Promise.reject(new CodeIDEError(`Tool has no invoke method: ${name}`, 'TOOL_NOT_FOUND'));
          return runtime.withExtension(found.owner, () => invoke.call(found.handler, options, token || CancellationToken.None));
        },
        onDidChangeChatModels: runtime._eventEmitter('lm.onDidChangeChatModels').event
      };
      api.comments = { createCommentController(id, label) { const c = new CommentController(runtime, id, label, runtime.currentExtensionId()); (runtime.commentControllers = runtime.commentControllers || new Map()).set(id, c); Promise.resolve(runtime._hostCall('comments', 'createCommentController', { id, label, extensionId: c._ext })).catch(noop); return c; } };
      api.tests = { createTestController(id, label) { const c = new TestController(runtime, id, label, runtime.currentExtensionId()); (runtime.testControllers = runtime.testControllers || new Map()).set(id, c); Promise.resolve(runtime._hostCall('tests', 'createTestController', { id, label, extensionId: c._ext })).catch(noop); return c; } };
      api.ports = { get tunnelFeatures() { return runtime.options.tunnelFeatures || {}; } };
      api.l10n = { t(message, ...args) { let result = String(message); args.forEach((arg, i) => { result = result.replace(new RegExp(`\\{${i}\\}`, 'g'), String(arg)); }); return result; } };
      api.commands.registerCommand('codeide.mobile.showCompatibilityReport', () => runtime.getCompatibilityReport());
      return api;
    }

    _configuration(section, scope) {
      const runtime = this;
      const snapshot = this._configurationCache || {};
      const prefix = section ? `${section}.` : '';
      return {
        get(key, defaultValue) { const full = `${prefix}${key}`; return Object.prototype.hasOwnProperty.call(snapshot, full) ? snapshot[full] : defaultValue; },
        has(key) { return Object.prototype.hasOwnProperty.call(snapshot, `${prefix}${key}`); },
        inspect(key) { const full = `${prefix}${key}`; return { key: full, defaultValue: undefined, globalValue: snapshot[full], workspaceValue: undefined, workspaceFolderValue: undefined, defaultLanguageValue: undefined, globalLanguageValue: undefined, workspaceLanguageValue: undefined, workspaceFolderLanguageValue: undefined }; },
        update(key, value, target) { return runtime._hostCall('workspace', 'updateConfiguration', { section, key, value, target, scope }); },
        get [Symbol.toStringTag]() { return 'WorkspaceConfiguration'; }
      };
    }

    _createStatusBarItem(alignment, priority) {
      const runtime = this; const id = `status-${this.currentExtensionId()}-${++this._providerCounter}`;
      const state = { id, alignment, priority, text: '', tooltip: undefined, color: undefined, backgroundColor: undefined, command: undefined, accessibilityInformation: undefined };
      let visible = false;
      const publish = (action) => runtime._hostCall('ui', 'statusBarItem', { action, item: clone(state) });
      const item = {
        get id() { return id; }, get alignment() { return state.alignment; }, get priority() { return state.priority; },
        get text() { return state.text; }, set text(v) { state.text = String(v); if (visible) publish('update').catch(noop); },
        get tooltip() { return state.tooltip; }, set tooltip(v) { state.tooltip = v; if (visible) publish('update').catch(noop); },
        get color() { return state.color; }, set color(v) { state.color = v; if (visible) publish('update').catch(noop); },
        get backgroundColor() { return state.backgroundColor; }, set backgroundColor(v) { state.backgroundColor = v; if (visible) publish('update').catch(noop); },
        get command() { return state.command; }, set command(v) { state.command = v; if (visible) publish('update').catch(noop); },
        get accessibilityInformation() { return state.accessibilityInformation; }, set accessibilityInformation(v) { state.accessibilityInformation = v; if (visible) publish('update').catch(noop); },
        show() { visible = true; return publish('show'); }, hide() { visible = false; return publish('hide'); }, dispose() { visible = false; return publish('dispose'); }
      };
      return item;
    }
    _createTerminal(options) {
      const runtime = this;
      const requestedId = `terminal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      let actualId = requestedId;
      const ready = (async () => {
        const extensionId = runtime.currentExtensionId();
        await runtime._permission('terminal.create', { options, extensionId });
        const terminal = await runtime._hostCall('terminal', 'create', { ...options, id: requestedId, mobile: true });
        actualId = terminal && (terminal.id || terminal.terminalId) || requestedId;
        instance.name = options.name || (terminal && terminal.name) || 'Linux Terminal';
        return terminal;
      })();
      const instance = {
        name: options.name || 'Linux Terminal', processId: ready.then((t) => t && t.processId), creationOptions: options,
        exitStatus: undefined, state: { isInteractedWith: false },
        sendText(text, addNewLine = true) { return ready.then(() => runtime._hostCall('terminal', 'sendText', { id: actualId, text: String(text), addNewLine })); },
        show(preserveFocus) { return ready.then(() => runtime._hostCall('terminal', 'show', { id: actualId, preserveFocus })); },
        hide() { return ready.then(() => runtime._hostCall('terminal', 'hide', { id: actualId })); },
        dispose() { runtime._terminals = (runtime._terminals || []).filter((t) => t !== instance); return ready.then(() => runtime._hostCall('terminal', 'dispose', { id: actualId })); },
        _id: requestedId, _ready: ready
      };
      ready.catch((error) => { instance.creationError = normalizeError(error); });
      this._terminals = this._terminals || []; this._terminals.push(instance); this._activeTerminal = instance;
      return instance;
    }
    _createWebviewPanel(viewType, title, showOptions, options) {
      const runtime = this; const id = `webview-${this.currentExtensionId()}-${++this._providerCounter}`;
      const messageEmitter = new Emitter(); const disposeEmitter = new Emitter();
      let html = '';
      const webview = {
        get html() { return html; },
        set html(value) { html = String(value || ''); Promise.resolve(runtime._hostCall('ui', 'webviewSetHtml', { id, html })).catch(noop); },
        options: { ...options }, cspSource: 'codeide-webview:',
        asWebviewUri(uri) { return Uri.parse(uri).with({ scheme: 'codeide-webview' }); },
        postMessage(message) { return runtime._hostCall('ui', 'webviewPostMessage', { id, message }); },
        onDidReceiveMessage: messageEmitter.event,
        _receive: (m) => messageEmitter.fire(m)
      };
      const panel = { viewType, title, webview, options, viewColumn: showOptions && showOptions.viewColumn || enums.ViewColumn.Active, active: true, visible: true,
        reveal(viewColumn, preserveFocus) { this.viewColumn = viewColumn || this.viewColumn; return runtime._hostCall('ui', 'webviewReveal', { id, viewColumn: this.viewColumn, preserveFocus }); },
        onDidDispose: disposeEmitter.event,
        dispose() { this.visible = false; disposeEmitter.fire(undefined); disposeEmitter.dispose(); return runtime._hostCall('ui', 'webviewDispose', { id }); },
        onDidChangeViewState: new Emitter().event
      };
      Promise.resolve(this._hostCall('ui', 'createWebviewPanel', { id, viewType, title, showOptions, options, mobilePresentation: 'adaptive-webview-surface' })).catch(noop);
      this.webviewPanels.set(id, { panel, webview, closedByHost: () => { panel.visible = false; disposeEmitter.fire(undefined); disposeEmitter.dispose(); } });
      const originalDispose = panel.dispose.bind(panel); panel.dispose = () => { runtime.webviewPanels.delete(id); return originalDispose(); };
      return panel;
    }
    _createTreeView(viewId, options) {
      const id = `tree-${this.currentExtensionId()}-${viewId}`;
      const runtime = this; const visibility = new Emitter();
      const tree = { onDidChangeVisibility: visibility.event, onDidChangeSelection: new Emitter().event, onDidExpandElement: new Emitter().event, onDidCollapseElement: new Emitter().event,
        get visible() { return true; }, get selection() { return []; }, reveal(element, revealOptions) { return runtime._hostCall('ui', 'treeReveal', { id, element, revealOptions }); }, dispose() { return runtime._hostCall('ui', 'treeDispose', { id }); } };
      Promise.resolve(runtime._hostCall('ui', 'createTreeView', { id, viewId, options, mobilePresentation: 'adaptive-tree-view' })).catch(noop);
      return tree;
    }
    _createDecorationType(options) { const id = `decoration-${this.currentExtensionId()}-${++this._providerCounter}`; const runtime = this; return { key: id, options, dispose() { return runtime._hostCall('ui', 'decorationType', { action: 'dispose', id }); } }; }

    async installFromDirectory(extensionPath, options = {}) {
      const fs = require('fs'); const path = require('path'); const root = path.resolve(extensionPath);
      const manifestPath = path.join(root, 'package.json');
      if (!fs.existsSync(manifestPath)) throw new CodeIDEError(`package.json not found in ${root}`, 'MANIFEST_NOT_FOUND');
      let manifest; try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (e) { throw new CodeIDEError(`Invalid extension package.json: ${e.message}`, 'INVALID_MANIFEST'); }
      const packageFiles = await this._readDirectoryPackage(root);
      return this._registerExtension(root, manifest, options, (entry) => this._resolveEntry(root, entry), packageFiles);
    }

    async _readDirectoryPackage(root) {
      const fs = nodeRequire && nodeRequire('fs'); const path = nodeRequire && nodeRequire('path');
      if (!fs || !path) throw new CodeIDEError('No hay un lector de archivos disponible para calcular la identidad del paquete', 'HASH_UNAVAILABLE');
      const out = Object.create(null); let totalBytes = 0; let fileCount = 0;
      const maxFiles = Number(this.options.maxPackageFiles) || 10000;
      const maxBytes = Number(this.options.maxPackageBytes) || 100 * 1024 * 1024;
      const walk = (dir, rel = '') => { for (const item of fs.readdirSync(dir, { withFileTypes: true })) { const absolute = path.join(dir, item.name); const name = rel ? `${rel}/${item.name}` : item.name; if (item.isSymbolicLink()) throw new CodeIDEError(`Symbolic links are not allowed in extension packages: ${name}`, 'PACKAGE_SYMLINK'); if (item.isDirectory()) walk(absolute, name); else if (item.isFile()) { const size = fs.statSync(absolute).size; fileCount++; totalBytes += size; if (fileCount > maxFiles) throw new CodeIDEError('El paquete contiene demasiados archivos', 'PACKAGE_TOO_MANY_FILES'); if (totalBytes > maxBytes) throw new CodeIDEError('El paquete supera el límite de tamaño', 'PACKAGE_TOO_LARGE'); out[name] = new Uint8Array(fs.readFileSync(absolute)); } } };
      walk(root); return out;
    }

    async _calculatePackageHash(files) {
      const names = Object.keys(files || {}).sort();
      if (!names.length) throw new CodeIDEError('El paquete está vacío; no se puede identificar', 'HASH_UNAVAILABLE');
      const encoder = new TextEncoder(); let digest;
      try {
        if (isFn(this.options.hashPackage)) {
          const chunks = []; let total = 0;
          for (const name of names) { const value = files[name]; const data = value instanceof Uint8Array ? value : encoder.encode(String(value)); const pathBytes = encoder.encode(name); const header = encoder.encode(`${pathBytes.length}:${data.length}:`); chunks.push(header, pathBytes, new Uint8Array([0]), data, new Uint8Array([10])); total += header.length + pathBytes.length + 1 + data.length + 1; }
          const bytes = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
          digest = await this.options.hashPackage(bytes);
        } else if (nodeRequire) {
          const hash = nodeRequire('crypto').createHash('sha256');
          for (const name of names) { const value = files[name]; const data = value instanceof Uint8Array ? value : encoder.encode(String(value)); const pathBytes = encoder.encode(name); hash.update(encoder.encode(`${pathBytes.length}:${data.length}:`)); hash.update(pathBytes); hash.update(Buffer.from([0])); hash.update(data); hash.update(Buffer.from([10])); }
          digest = hash.digest('hex');
        } else if (typeof crypto !== 'undefined' && crypto.subtle) {
          const chunks = []; let total = 0;
          for (const name of names) { const value = files[name]; const data = value instanceof Uint8Array ? value : encoder.encode(String(value)); const pathBytes = encoder.encode(name); const header = encoder.encode(`${pathBytes.length}:${data.length}:`); chunks.push(header, pathBytes, new Uint8Array([0]), data, new Uint8Array([10])); total += header.length + pathBytes.length + 1 + data.length + 1; }
          const bytes = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
          const hash = await crypto.subtle.digest('SHA-256', bytes); digest = Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('');
        } else {
          const chunks = []; let total = 0;
          for (const name of names) { const value = files[name]; const data = value instanceof Uint8Array ? value : encoder.encode(String(value)); const pathBytes = encoder.encode(name); const header = encoder.encode(`${pathBytes.length}:${data.length}:`); chunks.push(header, pathBytes, new Uint8Array([0]), data, new Uint8Array([10])); total += header.length + pathBytes.length + 1 + data.length + 1; }
          const bytes = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
          digest = sha256Pure(bytes); // respaldo: no hay hashPackage, ni Node, ni crypto.subtle
        }
      } catch (_) { digest = null; }
      if (!/^[a-f0-9]{64}$/i.test(String(digest || ''))) throw new CodeIDEError('No se pudo calcular SHA-256; instalación cancelada por seguridad', 'HASH_UNAVAILABLE');
      return String(digest).toLowerCase();
    }

    // Installs an extension whose files are already in memory (browser / WebView / Worker): { 'package.json': ..., 'extension.js': ... }.
    // Values may be strings or Uint8Array. Paths that try to leave the package are rejected.
    async installFromFiles(files, options = {}) {
      if (!files || typeof files !== 'object') throw new CodeIDEError('files must be an object of path -> content', 'INVALID_FILES');
      const norm = {};
      for (const [k, v] of Object.entries(files)) { const key = posixPath.normalize(String(k)).replace(/^\.?\/+/, ''); if (key.startsWith('..')) throw new CodeIDEError(`File path escapes the package: ${k}`, 'PATH_TRAVERSAL'); norm[key] = v; }
      const raw = norm['package.json'];
      if (raw === undefined) throw new CodeIDEError('package.json not found in the package', 'MANIFEST_NOT_FOUND');
      let manifest; try { manifest = JSON.parse((typeof raw === 'string' ? raw : new TextDecoder().decode(raw)).replace(/^\uFEFF/, '')); } catch (e) { throw new CodeIDEError(`Invalid extension package.json: ${e.message}`, 'INVALID_MANIFEST'); }
      const errors = this._validateManifest(manifest);
      if (errors.length) throw new CodeIDEError(`Invalid extension manifest: ${errors.join('; ')}`, 'INVALID_MANIFEST', errors);
      const root = `/ext/${manifest.publisher}.${manifest.name}`;
      const resolveEntry = (entry) => {
        const base = posixPath.normalize(String(entry)).replace(/^\.?\/+/, '');
        if (base.startsWith('..')) throw new CodeIDEError(`Extension entrypoint escapes its folder: ${entry}`, 'INVALID_ENTRYPOINT');
        for (const c of [base, `${base}.js`, `${base}.cjs`, `${base}/index.js`]) if (Object.prototype.hasOwnProperty.call(norm, c)) return `${root}/${c}`;
        throw new CodeIDEError(`Extension entrypoint not found: ${entry}`, 'INVALID_ENTRYPOINT');
      };
      return this._registerExtension(root, manifest, { ...options, installationType: options.installationType || 'files' }, resolveEntry, norm);
    }

    async _registerExtension(root, manifest, options, resolveEntry, files) {
      const errors = this._validateManifest(manifest);
      if (errors.length) throw new CodeIDEError(`Invalid extension manifest: ${errors.join('; ')}`, 'INVALID_MANIFEST', errors);
      const id = `${manifest.publisher}.${manifest.name}`;
      if (this.extensions.has(id) && !options.replace) throw new CodeIDEError(`Extension already installed: ${id}`, 'EXTENSION_EXISTS');
      const packageFiles = files || await this._readDirectoryPackage(root);
      const sha256 = await this._calculatePackageHash(packageFiles);
      const extension = { id, extensionPath: root, manifest, packageJSON: manifest, exports: undefined, isActive: false, status: 'installed', entrypoint: null, activationError: null, activatedAt: null, disposables: [], installationType: options.installationType || 'directory', sha256 };
      if (files && (options.installationType === 'files' || options.installationType === 'memory')) extension.files = files;
      const hasMain = typeof manifest.main === 'string' && manifest.main.length > 0;
      const hasBrowser = typeof manifest.browser === 'string' && manifest.browser.length > 0;
      const hosts = { ...this.availableHosts, ...(options.availableHosts || {}) };
      let kind = 'unavailable';
      if (hasMain && hosts.node) kind = 'node';
      else if (hasBrowser && hosts.web) kind = 'browser';
      else if (!hasMain && !hasBrowser) kind = 'declarative';
      let entryPath = null;
      if (kind === 'node') entryPath = resolveEntry(manifest.main);
      else if (kind === 'browser') entryPath = resolveEntry(manifest.browser);
      extension.entrypoint = { kind, path: entryPath, hasMain, hasBrowser, availableHosts: { node: !!hosts.node, web: !!hosts.web } };
      if (kind === 'unavailable') extension.status = 'requires-runtime';
      extension.extensionKind = asArray(manifest.extensionKind || (hasBrowser && !hasMain ? ['ui'] : ['workspace']));
      extension.capabilities = this._analyzeExtension(manifest, extension.entrypoint);
      this.extensions.set(id, extension); this.api.extensions.all = [...this.extensions.values()];
      const mobileContributions = this.layoutTranslator.translateContributions(manifest.contributes || {}, options.device || this.options.device || {});
      extension.mobileContributions = mobileContributions;
      if (this.host.ui && isFn(this.host.ui.applyContributions)) await this.host.ui.applyContributions({ extensionId: id, contributions: mobileContributions, raw: manifest.contributes || {} });
      this._activationEmitter.fire({ type: 'installed', extension });
      if (extension.entrypoint.kind === 'declarative') extension.status = 'ready-declarative';
      else if (extension.entrypoint.kind === 'browser') extension.status = 'ready-browser-pending';
      return this._publicExtension(extension);
    }

    async installFromVsix(vsixPath, destination, options = {}) {
      if (!this.host.extensions || !isFn(this.host.extensions.extractVsix)) throw new CapabilityUnavailableError('extensions.extractVsix', { message: 'Connect an archive extractor for VSIX packages, then install the extracted extension folder.' });
      const extracted = await this.host.extensions.extractVsix({ vsixPath, destination, extensionId: options.extensionId });
      const folder = typeof extracted === 'string' ? extracted : extracted && (extracted.extensionPath || extracted.path);
      if (!folder) throw new CodeIDEError('The VSIX extractor did not return an extension folder', 'VSIX_EXTRACTION_FAILED');
      return this.installFromDirectory(folder, { ...options, installationType: 'vsix' });
    }
    async scanExtensionsDirectory(root, options = {}) {
      const fs = require('fs'); const path = require('path');
      const absoluteRoot = path.resolve(root);
      if (!fs.existsSync(absoluteRoot) || !fs.statSync(absoluteRoot).isDirectory()) throw new CodeIDEError(`Extension directory does not exist: ${absoluteRoot}`, 'EXTENSION_DIRECTORY_NOT_FOUND');
      const installed = []; const failures = [];
      for (const entry of fs.readdirSync(absoluteRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(absoluteRoot, entry.name);
        if (!fs.existsSync(path.join(candidate, 'package.json'))) continue;
        try { installed.push(await this.installFromDirectory(candidate, options)); }
        catch (error) { failures.push({ folder: entry.name, error: normalizeError(error) }); }
      }
      return { installed, failures };
    }

    _resolveEntry(root, entry) {
      const path = pathModule(); const resolved = path.resolve(root, entry);
      if (!pathInside(root, resolved)) throw new CodeIDEError(`Extension entrypoint escapes its folder: ${entry}`, 'INVALID_ENTRYPOINT');
      return resolved;
    }
    _validateManifest(m) {
      const errors = [];
      if (!m || typeof m !== 'object') return ['manifest must be a JSON object'];
      if (!m.name || typeof m.name !== 'string') errors.push('name is required');
      if (!m.publisher || typeof m.publisher !== 'string') errors.push('publisher is required');
      if (!m.version || typeof m.version !== 'string') errors.push('version is required');
      if (!m.engines || !m.engines.vscode) errors.push('engines.vscode is required for VS Code-style extensions');
      if (m.contributes && !isObject(m.contributes)) errors.push('contributes must be an object');
      return errors;
    }
    _analyzeExtension(manifest, entrypoint) {
      const reasons = []; let score = 100; const c = manifest.contributes || {};
      const riskyOrDesktop = ['debuggers','typescriptServerPlugins','localizations','mcpServerDefinitionProviders'];
      for (const key of riskyOrDesktop) if (c[key]) { score -= 8; reasons.push(`${key} requires a dedicated adapter or additional runtime support`); }
      if (manifest.main && !manifest.browser) reasons.push('Node entrypoint: runs in the Linux Extension Host, not inside the WebView');
      if (manifest.browser && !manifest.main) reasons.push('Browser entrypoint: requires the separate browser/WebWorker extension runtime');
      if (manifest.extensionKind && asArray(manifest.extensionKind).includes('ui')) reasons.push('UI extension kind may depend on desktop-only capabilities');
      const nativeModules = asArray(manifest.__codeideNativeModules);
      if (nativeModules.length) { score -= nativeModules.length * 5; reasons.push(`Native modules declared: ${nativeModules.join(', ')}`); }
      const unknownContributionPoints = Object.keys(c).filter((key) => !CONTRIBUTION_POINTS.includes(key));
      if (unknownContributionPoints.length) reasons.push(`Unknown/new contribution points preserved for future adapters: ${unknownContributionPoints.join(', ')}`);
      return { score: Math.max(0, score), level: score >= 90 ? 'promising' : score >= 65 ? 'needs-adapters' : 'high-adaptation', reasons, entrypoint: entrypoint.kind, contributionPoints: Object.keys(c), unknownContributionPoints };
    }
    _publicExtension(ext) { return { id: ext.id, extensionPath: ext.extensionPath, packageJSON: ext.manifest, isActive: ext.isActive, status: ext.status, entrypoint: ext.entrypoint && ext.entrypoint.kind, sha256: ext.sha256, entrypointDetails: clone(ext.entrypoint), capabilities: clone(ext.capabilities), mobileContributions: clone(ext.mobileContributions) }; }
    _getExtension(id) { const ext = this.extensions.get(id); if (!ext) return undefined; const runtime = this; return { id, extensionUri: Uri.file(ext.extensionPath), extensionPath: ext.extensionPath, packageJSON: ext.manifest, get isActive() { return ext.isActive; }, get exports() { return ext.exports; }, activate() { return runtime.activate(id); } }; }

    async start() {
      if (this._started) return;
      this._started = true;
      for (const ext of this.extensions.values()) {
        const events = asArray(ext.manifest.activationEvents);
        if (events.includes('*') || events.includes('onStartupFinished')) await this.activate(ext.id).catch((e) => { ext.activationError = normalizeError(e); });
        else if (ext.entrypoint.kind === 'declarative') ext.status = 'ready-declarative';
      }
    }
    async activateByEvent(event) {
      const activated = [];
      for (const ext of this.extensions.values()) {
        if (ext.isActive || ext.entrypoint.kind === 'declarative') continue;
        const events = asArray(ext.manifest.activationEvents);
        if (events.includes('*') || events.includes(event) || (event.startsWith('onCommand:') && events.includes('onCommand:*'))) {
          try { await this.activate(ext.id); activated.push(ext.id); } catch (error) { ext.activationError = normalizeError(error); }
        }
      }
      return activated;
    }
    async activate(id) {
      const ext = this.extensions.get(id); if (!ext) throw new CodeIDEError(`Extension not installed: ${id}`, 'EXTENSION_NOT_FOUND');
      if (ext.isActive) return ext.exports;
      if (!ext.entrypoint || ext.entrypoint.kind === 'declarative') return {};
      if (ext.entrypoint.kind === 'unavailable') {
        ext.status = 'requires-runtime';
        throw new CapabilityUnavailableError('extension.host', { extensionId: id, entrypoint: ext.entrypoint, message: 'No hay un Extension Host disponible para los puntos de entrada de este paquete.' });
      }
      if (ext.entrypoint.kind === 'browser') {
        if (!this.host.browserExtensions || !isFn(this.host.browserExtensions.activate)) {
          ext.status = 'requires-browser-runtime';
          throw new CapabilityUnavailableError('browserExtensions.activate', { extensionId: id, message: 'This package has a browser entrypoint. It is not safe to run it as a Node extension.' });
        }
        await this._permission('extension.execute', { extensionId: id, entrypoint: 'browser' });
        ext.exports = await this.host.browserExtensions.activate({ extensionId: id, extensionPath: ext.extensionPath, entrypoint: ext.entrypoint.path, manifest: ext.manifest, files: ext.files || null });
        ext.isActive = true; ext.status = 'active-browser'; ext.activatedAt = Date.now(); return ext.exports;
      }
      await this._permission('extension.execute', { extensionId: id, entrypoint: 'node', extensionPath: ext.extensionPath });
      const path = pathModule();
      if (ext.files ? !Object.prototype.hasOwnProperty.call(ext.files, path.relative(ext.extensionPath, ext.entrypoint.path)) : !['', '.js', '.cjs', '.mjs', '.json', '/index.js'].some((suffix) => nodeRequire('fs').existsSync(ext.entrypoint.path + suffix))) throw new CodeIDEError(`Extension entry file not found: ${path.relative(ext.extensionPath, ext.entrypoint.path)}`, 'ENTRYPOINT_NOT_FOUND');
      const context = await this._createExtensionContext(ext);
      ext.context = context;
      await this.withExtension(id, async () => {
        // Loading inside the extension's async context ensures top-level
        // registrations are owned by the correct extension.
        const moduleExports = ext.files ? this._loadFromFiles(ext) : this.options.isolation === 'process' ? require(ext.entrypoint.path) : this._loadSandboxed(ext);
        const activateFn = moduleExports && (moduleExports.activate || moduleExports.default && moduleExports.default.activate);
        ext.exports = moduleExports; ext.moduleExports = moduleExports; // deactivate() lives on the MODULE, while ext.exports becomes activate()'s return value
        if (isFn(activateFn)) {
          let timer;
          try {
            const activation = Promise.resolve(activateFn(context));
            ext.exports = await Promise.race([activation, new Promise((_, reject) => { timer = setTimeout(() => reject(new CodeIDEError(`Extension activation timed out: ${id}`, 'ACTIVATION_TIMEOUT')), this.options.activationTimeout); })]);
          } finally { if (timer) clearTimeout(timer); }
        }
      });
      ext.disposables = context.subscriptions;
      ext.isActive = true; ext.status = 'active-node'; ext.activatedAt = Date.now();
      if (this.host.ui && isFn(this.host.ui.extensionStatusChanged)) await this.host.ui.extensionStatusChanged({ extensionId: id, status: ext.status });
      return ext.exports;
    }
    // Loads a CommonJS extension inside a separate vm context: no real process/require/eval, a closed list of Node modules,
    // synchronous time limits and a host-controlled module table (host.modules, see codeide-power-layer.js).
    // NOTE: node:vm is a LAYER, not a security boundary. For untrusted extensions also run this whole host in a separate
    // OS-level sandbox (separate process with --permission, container, or PRoot with minimal mounts).
    _loadSandboxed(ext) {
      const fs = require('fs'), path = require('path'), vm = require('vm'), util = require('util');
      const runtime = this, id = ext.id, root = path.resolve(ext.extensionPath), syncTimeout = this.options.syncTimeout;
      const inside = (p) => pathInside(root, p);
      const ctx = vm.createContext(Object.create(null), { name: `ext:${id}`, codeGeneration: { strings: false, wasm: false } });
      const bridge = vm.runInContext('(function (f) { return function () { return f.apply(undefined, arguments); }; })', ctx);
      const caller = vm.runInContext('(function (f, t, a) { return f.apply(t, a); })', ctx);
      const withTimeout = (f, t, a) => { ctx.__c = caller; ctx.__f = f; ctx.__t = t; ctx.__a = a; try { return vm.runInContext('__c(__f, __t, __a)', ctx, { timeout: syncTimeout }); } finally { delete ctx.__c; delete ctx.__f; delete ctx.__t; delete ctx.__a; } };
      const emit = (level) => bridge((...a) => { try { if (runtime.host.ui && isFn(runtime.host.ui.log)) runtime.host.ui.log({ extensionId: id, level, message: util.format(...a).slice(0, 2000) }); } catch (_) {} });
      const timers = new Set(); const MAX_TIMERS = 200;
      const setT = (kind, clear) => bridge((fn, ms, ...a) => { if (timers.size >= MAX_TIMERS || !isFn(fn)) return undefined; const h = kind(() => { if (kind === setTimeout) timers.delete(h); try { fn(...a); } catch (_) {} }, ms); timers.add(h); return h; });
      const clearT = bridge((h) => { timers.delete(h); clearTimeout(h); clearInterval(h); });
      const fakeProcess = Object.freeze({ platform: 'linux', arch: 'x64', env: Object.freeze({}), version: 'v22.0.0', versions: Object.freeze({ node: '22.0.0' }), argv: Object.freeze([]), pid: 1, title: 'codeide', execPath: '/codeide/node',
        cwd: bridge(() => root), nextTick: bridge((f, ...a) => queueMicrotask(() => f(...a))), emitWarning: bridge(() => {}), on: bridge(() => undefined), once: bridge(() => undefined), off: bridge(() => undefined),
        exit: bridge(() => { throw new CodeIDEError('process.exit is blocked in the sandbox', 'BLOCKED'); }), hrtime: bridge((x) => process.hrtime(x)), uptime: bridge(() => process.uptime()) });
      Object.assign(ctx, { console: Object.freeze({ log: emit('info'), info: emit('info'), warn: emit('warn'), error: emit('error'), debug: emit('debug') }), process: fakeProcess, Buffer, URL, URLSearchParams, TextEncoder, TextDecoder,
        queueMicrotask: bridge((f) => queueMicrotask(f)), setTimeout: setT(setTimeout), setInterval: setT(setInterval), clearTimeout: clearT, clearInterval: clearT, setImmediate: bridge((f, ...a) => setImmediate(f, ...a)),
        atob: bridge((v) => Buffer.from(String(v), 'base64').toString('latin1')), btoa: bridge((v) => Buffer.from(String(v), 'latin1').toString('base64')) });
      vm.runInContext('globalThis.global = globalThis; globalThis.self = globalThis;', ctx);
      const SAFE = { path: path.posix, util, events: require('events'), assert: require('assert'), url: require('url'), querystring: require('querystring'), string_decoder: require('string_decoder'), buffer: { Buffer },
        os: { EOL: '\n', platform: () => 'linux', arch: () => 'x64', homedir: () => '/', tmpdir: () => '/tmp', hostname: () => 'codeide', type: () => 'Linux', release: () => '', cpus: () => [], totalmem: () => 0, freemem: () => 0, endianness: () => 'LE' } };
      const BLOCKED = new Set(['fs', 'fs/promises', 'child_process', 'net', 'tls', 'dgram', 'http', 'https', 'http2', 'dns', 'cluster', 'worker_threads', 'vm', 'v8', 'inspector', 'repl', 'module', 'process', 'zlib', 'stream', 'readline', 'tty', 'perf_hooks', 'async_hooks', 'wasi', 'crypto']);
      const hostModules = this.host.modules || {}; const hostCache = new Map();
      const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } };
      const probe = (b) => { for (const c of [b, `${b}.js`, `${b}.json`, `${b}.cjs`, path.join(b, 'index.js')]) if (inside(c) && isFile(c)) return c; const pj = path.join(b, 'package.json'); if (inside(pj) && isFile(pj)) { try { const m = JSON.parse(fs.readFileSync(pj, 'utf8')); if (m.main) return probe(path.resolve(b, m.main)); } catch (_) {} } return null; };
      const resolveFrom = (dir, spec) => { if (spec[0] === '.' || spec[0] === '/') { const r = probe(path.resolve(dir, spec)); if (r) return r; } else { let d = dir; for (let i = 0; i < 30 && inside(d); i++) { const r = probe(path.join(d, 'node_modules', spec)); if (r) return r; if (d === root) break; d = path.dirname(d); } } throw new CodeIDEError(`Module '${spec}' was not found inside the extension`, 'MODULE_NOT_FOUND'); };
      const cache = new Map();
      const makeRequire = (dir) => (spec) => {
        spec = String(spec).replace(/^node:/, '');
        if (spec === 'vscode') return runtime.api;
        if (Object.prototype.hasOwnProperty.call(hostModules, spec)) { if (!hostCache.has(spec)) { const m = hostModules[spec]; hostCache.set(spec, isFn(m) ? m({ extensionId: id, extensionPath: root, runtime, builtin: (n) => SAFE[n] }) : m); } return hostCache.get(spec); }
        if (Object.prototype.hasOwnProperty.call(SAFE, spec)) return SAFE[spec];
        if (BLOCKED.has(spec)) throw new CapabilityUnavailableError(`node:${spec}`, { extensionId: id, message: `Module '${spec}' is blocked in the sandbox. The host may provide it through host.modules (see codeide-power-layer.js).` });
        return load(resolveFrom(dir, spec));
      };
      const load = (file) => {
        if (cache.has(file)) return cache.get(file).exports;
        if (!inside(file)) throw new CodeIDEError('Path outside the extension', 'PATH_TRAVERSAL');
        if (/\.json$/i.test(file)) { const m = { exports: JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) }; cache.set(file, m); return m.exports; }
        if (fs.statSync(file).size > 12 * 1024 * 1024) throw new CodeIDEError('Extension file too large', 'FILE_TOO_LARGE');
        const code = fs.readFileSync(file, 'utf8'); const mod = { exports: {}, id: file, filename: file }; cache.set(file, mod);
        const fn = new vm.Script(`(function (exports, require, module, __filename, __dirname) {${code.replace(/^#!.*/, '')}\n})`, { filename: file }).runInContext(ctx, { timeout: syncTimeout });
        withTimeout(fn, mod.exports, [mod.exports, makeRequire(path.dirname(file)), mod, file, path.dirname(file)]);
        return mod.exports;
      };
      const exp = load(ext.entrypoint.path);
      for (const name of ['activate', 'deactivate']) { const holder = exp && isFn(exp[name]) ? exp : exp && exp.default && isFn(exp.default[name]) ? exp.default : null; if (holder) { const orig = holder[name]; try { holder[name] = (...a) => withTimeout(orig, holder, a); } catch (_) {} } }
      ext.sandbox = { dispose() { for (const h of timers) { clearTimeout(h); clearInterval(h); } timers.clear(); } };
      return exp;
    }
    // Loads a CommonJS extension from in-memory files. There is no Node here: a closed list of modules is emulated
    // (path, events, util, fs read-only, os, url, assert, buffer). The isolation comes from WHERE this runs: a Worker inside a jail
    // iframe with no network and no access to the app (see codeide-web-host.js). Do not use it in a process that holds secrets.
    _loadFromFiles(ext) {
      const runtime = this, id = ext.id, files = ext.files, root = ext.extensionPath, P = posixPath;
      const dec = (b) => (typeof b === 'string' ? b : new TextDecoder().decode(b)); const enc = (s) => new TextEncoder().encode(s);
      const safeJson = (x) => { try { return typeof x === 'string' ? x : x instanceof Error ? (x.stack || x.message) : JSON.stringify(x); } catch (_) { return String(x); } };
      const fmt = (...a) => a.map(safeJson).join(' ');
      const emit = (level) => (...a) => { try { if (runtime.host.ui && isFn(runtime.host.ui.log)) runtime.host.ui.log({ extensionId: id, level, message: fmt(...a).slice(0, 2000) }); } catch (_) {} };
      const hexOf = (u) => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('');
      class Buf extends Uint8Array {
        static from(v, e) { if (typeof v === 'string') { if (e === 'base64') { const bin = atob(v); const o = new Buf(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; } if (e === 'hex') { const o = new Buf(v.length >> 1); for (let i = 0; i < o.length; i++) o[i] = parseInt(v.substr(i * 2, 2), 16); return o; } const u = enc(v); const o = new Buf(u.length); o.set(u); return o; } const o = new Buf(v.length); o.set(v); return o; }
        static alloc(n, fill = 0) { const o = new Buf(n); if (fill) o.fill(fill); return o; }
        static isBuffer(x) { return x instanceof Buf; }
        static byteLength(s) { return typeof s === 'string' ? enc(s).length : s.length; }
        static concat(list) { const n = list.reduce((a, b) => a + b.length, 0); const o = new Buf(n); let i = 0; for (const b of list) { o.set(b, i); i += b.length; } return o; }
        toString(e = 'utf8') { if (e === 'hex') return hexOf(this); if (e === 'base64') { let s = ''; for (let i = 0; i < this.length; i += 8192) s += String.fromCharCode.apply(null, this.subarray(i, i + 8192)); return btoa(s); } if (e === 'latin1' || e === 'binary' || e === 'ascii') return String.fromCharCode.apply(null, this); return dec(this); }
        toJSON() { return { type: 'Buffer', data: Array.from(this) }; }
        slice(a, b) { return Buf.from(this.subarray(a, b)); }
      }
      class EE {
        constructor() { this._ev = {}; }
        on(n, f) { (this._ev[n] = this._ev[n] || []).push(f); return this; } addListener(n, f) { return this.on(n, f); } prependListener(n, f) { (this._ev[n] = this._ev[n] || []).unshift(f); return this; }
        once(n, f) { const w = (...a) => { this.off(n, w); f.apply(this, a); }; w.listener = f; return this.on(n, w); }
        off(n, f) { this._ev[n] = (this._ev[n] || []).filter((x) => x !== f && x.listener !== f); return this; } removeListener(n, f) { return this.off(n, f); }
        removeAllListeners(n) { if (n === undefined) this._ev = {}; else delete this._ev[n]; return this; }
        emit(n, ...a) { const l = (this._ev[n] || []).slice(); if (!l.length) { if (n === 'error') throw a[0] instanceof Error ? a[0] : new Error(String(a[0])); return false; } for (const f of l) f.apply(this, a); return true; }
        listenerCount(n) { return (this._ev[n] || []).length; } listeners(n) { return (this._ev[n] || []).map((x) => x.listener || x); } setMaxListeners() { return this; }
      }
      EE.EventEmitter = EE; EE.once = (em, n) => new Promise((ok) => em.once(n, (...a) => ok(a)));
      const rel = (p) => { let s = String(p); if (s === root || s.startsWith(root + '/')) s = s.slice(root.length); return P.normalize('/' + s).replace(/^\/+/, ''); };
      const enoent = (p) => Object.assign(new Error(`ENOENT: no such file or directory, '${String(p).slice(0, 200)}'`), { code: 'ENOENT', errno: -2 });
      const erofs = () => Object.assign(new Error('EROFS: the sandbox does not allow writing files'), { code: 'EROFS', errno: -30 });
      const has = (k) => Object.prototype.hasOwnProperty.call(files, k);
      const isDir = (k) => k === '' || Object.keys(files).some((f) => f.startsWith(k + '/'));
      const readSync = (p, o) => { const k = rel(p); if (!has(k)) throw enoent(p); const d = files[k]; const e = typeof o === 'string' ? o : o && o.encoding; if (e) return dec(d); return Buf.from(typeof d === 'string' ? enc(d) : d); };
      const statSync = (p) => { const k = rel(p), f = has(k), d = !f && isDir(k); if (!f && !d) throw enoent(p); return { size: f ? (typeof files[k] === 'string' ? enc(files[k]).length : files[k].length) : 0, isFile: () => f, isDirectory: () => d, isSymbolicLink: () => false, mtimeMs: 0 }; };
      const readdirSync = (p) => { const k = rel(p); if (!isDir(k)) throw enoent(p); const s = new Set(); for (const f of Object.keys(files)) if (!k || f.startsWith(k + '/')) s.add(f.slice(k ? k.length + 1 : 0).split('/')[0]); return [...s]; };
      const fsSync = { readFileSync: readSync, existsSync: (p) => { const k = rel(p); return has(k) || isDir(k); }, statSync, lstatSync: statSync, readdirSync, accessSync: (p) => { statSync(p); } };
      const cb = (f) => (...a) => { const c = typeof a[a.length - 1] === 'function' ? a.pop() : null; let r, e = null; try { r = f(...a); } catch (x) { e = x; } if (c) queueMicrotask(() => c(e, r)); };
      const fsMod = { ...fsSync, readFile: cb(readSync), readdir: cb(readdirSync), stat: cb(statSync), lstat: cb(statSync), access: cb(fsSync.accessSync), constants: { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 },
        promises: { readFile: async (...a) => readSync(...a), readdir: async (...a) => readdirSync(...a), stat: async (...a) => statSync(...a), lstat: async (...a) => statSync(...a), access: async (...a) => fsSync.accessSync(...a) } };
      for (const n of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'unlinkSync', 'rmSync', 'rmdirSync', 'renameSync', 'copyFileSync', 'createWriteStream', 'writeFile', 'appendFile', 'mkdir', 'unlink', 'rm', 'rmdir', 'rename', 'copyFile']) fsMod[n] = () => { throw erofs(); };
      for (const n of ['writeFile', 'appendFile', 'mkdir', 'unlink', 'rm', 'rmdir', 'rename', 'copyFile']) fsMod.promises[n] = () => Promise.reject(erofs());
      const util = { format: (...a) => (typeof a[0] === 'string' && /%[sdj%]/.test(a[0]) ? a[0].replace(/%[sdj%]/g, (m) => { if (m === '%%') return '%'; const v = a.splice(1, 1)[0]; return m === '%d' ? String(Number(v)) : m === '%j' ? safeJson(v) : String(v); }) + (a.length > 1 ? ' ' + a.slice(1).map(safeJson).join(' ') : '') : fmt(...a)),
        inspect: (x) => safeJson(x), inherits: (c, s) => { Object.setPrototypeOf(c.prototype, s.prototype); Object.setPrototypeOf(c, s); }, TextEncoder, TextDecoder,
        promisify: (f) => (...a) => new Promise((ok, no) => f(...a, (e, r) => (e ? no(e) : ok(r)))), types: { isPromise: (x) => !!x && isFn(x.then) } };
      const assertFn = (v, m) => { if (!v) throw Object.assign(new Error(m || 'Assertion failed'), { name: 'AssertionError', code: 'ERR_ASSERTION' }); };
      const assertMod = Object.assign(assertFn, { ok: assertFn, equal: (a, b, m) => assertFn(a == b, m), strictEqual: (a, b, m) => assertFn(Object.is(a, b), m), notStrictEqual: (a, b, m) => assertFn(!Object.is(a, b), m), deepStrictEqual: (a, b, m) => assertFn(safeJson(a) === safeJson(b), m), deepEqual: (a, b, m) => assertFn(safeJson(a) === safeJson(b), m), throws: (f, _e, m) => { let t = false; try { f(); } catch (_) { t = true; } assertFn(t, m || 'Missing expected exception'); }, fail: (m) => assertFn(false, m) });
      const urlMod = { URL, URLSearchParams, fileURLToPath: (u) => decodeURIComponent(String(u).replace(/^file:\/\//, '')), pathToFileURL: (p) => new URL('file://' + p), parse: (s) => { try { const u = new URL(s); return { protocol: u.protocol, host: u.host, hostname: u.hostname, port: u.port, pathname: u.pathname, search: u.search, hash: u.hash, href: u.href }; } catch (_) { return { href: String(s) }; } } };
      const osMod = { EOL: '\n', platform: () => 'linux', arch: () => 'x64', homedir: () => '/', tmpdir: () => '/tmp', hostname: () => 'codeide', type: () => 'Linux', release: () => '', cpus: () => [], totalmem: () => 0, freemem: () => 0, endianness: () => 'LE' };
      const procMod = Object.freeze({ platform: 'linux', arch: 'x64', env: Object.freeze({}), version: 'v22.0.0', versions: Object.freeze({ node: '22.0.0' }), argv: Object.freeze([]), pid: 1, title: 'codeide', cwd: () => root, nextTick: (f, ...a) => queueMicrotask(() => f(...a)), emitWarning: noop, on: noop, once: noop, off: noop, exit() { throw new CodeIDEError('process.exit is blocked in the sandbox', 'BLOCKED'); }, hrtime: Object.assign(() => [0, 0], { bigint: () => BigInt(0) }), uptime: () => 0, memoryUsage: () => ({ rss: 0, heapTotal: 0, heapUsed: 0, external: 0 }) });
      const consoleMod = Object.freeze({ log: emit('info'), info: emit('info'), warn: emit('warn'), error: emit('error'), debug: emit('debug') });
      const SAFE = { path: Object.assign({}, P, { posix: P }), events: EE, util, assert: assertMod, url: urlMod, os: osMod, fs: fsMod, 'fs/promises': fsMod.promises, buffer: { Buffer: Buf }, process: procMod };
      const BLOCKED = new Set(['child_process', 'net', 'tls', 'dgram', 'http', 'https', 'http2', 'dns', 'cluster', 'worker_threads', 'vm', 'v8', 'inspector', 'repl', 'module', 'zlib', 'stream', 'readline', 'tty', 'perf_hooks', 'async_hooks', 'wasi', 'crypto', 'querystring', 'string_decoder']);
      const hostModules = this.host.modules || {}; const hostCache = new Map(); const cache = new Map();
      const probe = (b) => { for (const c of [b, `${b}.js`, `${b}.json`, `${b}.cjs`, `${b}/index.js`]) if (has(c)) return c; const pj = `${b}/package.json`; if (has(pj)) { try { const m = JSON.parse(dec(files[pj])); if (m.main) return probe(P.normalize(`${b}/${m.main}`).replace(/^\/+/, '')); } catch (_) {} } return null; };
      const resolveFrom = (dir, spec) => {
        let k = null;
        if (spec[0] === '.' || spec[0] === '/') k = probe(P.normalize(`${dir}/${spec}`).replace(/^\/+/, ''));
        else { let d = dir; for (let i = 0; i < 30; i++) { k = probe(`${d ? d + '/' : ''}node_modules/${spec}`); if (k || !d) break; d = d.replace(/\/?[^/]*$/, ''); } }
        if (!k) throw new CodeIDEError(`Module '${spec}' was not found inside the extension`, 'MODULE_NOT_FOUND');
        return k;
      };
      // `global` propio de cada extensión: no es el global real, solo un objeto con lo seguro (muchas librerías como graceful-fs guardan estado en `global`)
      const sbGlobal = {}; for (const n of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'TextEncoder', 'TextDecoder', 'URL', 'URLSearchParams', 'AbortController', 'AbortSignal', 'performance', 'structuredClone']) { if (typeof globalThis[n] !== 'undefined') sbGlobal[n] = globalThis[n]; }
      Object.assign(sbGlobal, { process: procMod, Buffer: Buf, console: consoleMod }); sbGlobal.global = sbGlobal;
      const makeRequire = (dir) => (spec) => {
        spec = String(spec).replace(/^node:/, '');
        if (spec === 'vscode') return runtime.api;
        if (Object.prototype.hasOwnProperty.call(hostModules, spec)) { if (!hostCache.has(spec)) { const m = hostModules[spec]; hostCache.set(spec, isFn(m) ? m({ extensionId: id, extensionPath: root, runtime, builtin: (n) => SAFE[n] }) : m); } return hostCache.get(spec); }
        if (Object.prototype.hasOwnProperty.call(SAFE, spec)) return SAFE[spec];
        if (BLOCKED.has(spec)) throw new CapabilityUnavailableError(`node:${spec}`, { extensionId: id, message: `Module '${spec}' is not available inside the WebView host. A plugin that needs it must run in the Linux (Android) host.` });
        return load(resolveFrom(dir, spec));
      };
      const load = (k) => {
        if (cache.has(k)) return cache.get(k).exports;
        if (/\.json$/i.test(k)) { const m = { exports: JSON.parse(dec(files[k]).replace(/^\uFEFF/, '')) }; cache.set(k, m); return m.exports; }
        const code = dec(files[k]); if (code.length > 12 * 1024 * 1024) throw new CodeIDEError('Extension file too large', 'FILE_TOO_LARGE');
        const mod = { exports: {}, id: k, filename: `${root}/${k}` }; cache.set(k, mod); const dir = k.includes('/') ? k.slice(0, k.lastIndexOf('/')) : '';
        const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', 'process', 'Buffer', 'console', 'global', `${code.replace(/^#!.*/, '')}\n//# sourceURL=${root}/${k}`);
        fn.call(mod.exports, mod.exports, makeRequire(dir), mod, `${root}/${k}`, `${root}${dir ? '/' + dir : ''}`, procMod, Buf, consoleMod, sbGlobal);
        return mod.exports;
      };
      return load(rel(ext.entrypoint.path));
    }
    async deactivate(id) {
      const ext = this.extensions.get(id); if (!ext || !ext.isActive) return;
      const mod = ext.moduleExports; const deact = mod && (isFn(mod.deactivate) ? mod.deactivate : mod.default && isFn(mod.default.deactivate) ? mod.default.deactivate : null);
      try { if (deact) await this.withExtension(id, () => deact.call(mod)); } finally {
        for (const d of (ext.disposables || []).slice().reverse()) if (d && isFn(d.dispose)) d.dispose();
        if (ext.sandbox) { ext.sandbox.dispose(); ext.sandbox = undefined; } ext.isActive = false; ext.status = 'installed'; ext.exports = undefined; ext.moduleExports = undefined; ext.context = undefined;
      }
    }
    async uninstall(id) { await this.deactivate(id); const ext = this.extensions.get(id); if (!ext) return false; this.extensions.delete(id); this.api.extensions.all = [...this.extensions.values()]; if (this.host.ui && isFn(this.host.ui.removeContributions)) await this.host.ui.removeContributions({ extensionId: id }); return true; }

    async _createExtensionContext(ext) {
      const fs = nodeRequire && !ext.files ? nodeRequire('fs') : null; const path = pathModule();
      const storageRoot = path.resolve(this.options.storagePath || '/codeide-storage', safeName(ext.id));
      const globalRoot = path.join(storageRoot, 'global'); const workspaceRoot = path.join(storageRoot, 'workspace');
      const initial = (this.options.initialState && this.options.initialState[ext.id]) || {}; const globalFile = path.join(globalRoot, 'state.json');
      if (fs) { fs.mkdirSync(globalRoot, { recursive: true }); fs.mkdirSync(workspaceRoot, { recursive: true }); }
      const readState = fs ? (target) => { try { return JSON.parse(fs.readFileSync(target, 'utf8')); } catch (_) { return {}; } } : (target) => (target === globalFile ? initial.global : initial.workspace) || {};
      const writeState = fs ? (target, data) => { const temp = `${target}.tmp`; fs.writeFileSync(temp, JSON.stringify(data, null, 2)); fs.renameSync(temp, target); }
        : (target, data) => { try { Promise.resolve(this._hostCall('storage', 'save', { extensionId: ext.id, scope: target === globalFile ? 'global' : 'workspace', data })).catch(noop); } catch (_) {} };
      const globalState = new Memento(readState(path.join(globalRoot, 'state.json')), (data) => writeState(path.join(globalRoot, 'state.json'), data));
      const workspaceState = new Memento(readState(path.join(workspaceRoot, 'state.json')), (data) => writeState(path.join(workspaceRoot, 'state.json'), data));
      const subscriptions = [];
      const context = {
        subscriptions, extensionPath: ext.extensionPath, extensionUri: Uri.file(ext.extensionPath), extensionMode: enums.ExtensionMode.Production,
        globalState, workspaceState, storagePath: workspaceRoot, globalStoragePath: globalRoot,
        storageUri: Uri.file(workspaceRoot), globalStorageUri: Uri.file(globalRoot), logPath: path.join(storageRoot, 'logs'), logUri: Uri.file(path.join(storageRoot, 'logs')),
        extension: this._getExtension(ext.id), secrets: { get: (key) => this._hostCall('secrets', 'get', { extensionId: ext.id, key }), store: (key, value) => this._hostCall('secrets', 'store', { extensionId: ext.id, key, value }), delete: (key) => this._hostCall('secrets', 'delete', { extensionId: ext.id, key }), onDidChange: this._eventEmitter(`secrets.${ext.id}.onDidChange`).event },
        asAbsolutePath(relativePath) { const absolute = path.resolve(ext.extensionPath, relativePath); if (!pathInside(ext.extensionPath, absolute)) throw new CodeIDEError('Extension path traversal blocked', 'PATH_TRAVERSAL'); return absolute; },
        environmentVariableCollection: { persistent: false, description: 'CodeIDE extension environment collection', replace: noop, append: noop, prepend: noop, get: () => undefined, forEach: noop, delete: noop, clear: noop, [Symbol.iterator]: function* () {} },
        languageModelAccessInformation: { onDidChange: this._eventEmitter(`languageModelAccess.${ext.id}.onDidChange`).event, canSendRequest: () => false }
      };
      return context;
    }

    async invokeProvider(key, method, args = []) {
      const provider = this.providers.get(key); if (!provider) throw new CodeIDEError(`Provider not found: ${key}`, 'PROVIDER_NOT_FOUND');
      const fn = provider.handler && provider.handler[method];
      if (!isFn(fn)) throw new CodeIDEError(`Provider method not found: ${method}`, 'PROVIDER_METHOD_NOT_FOUND');
      return this.withExtension(provider.owner, () => fn.apply(provider.handler, args));
    }
    async invokeCommand(command, ...args) { await this.activateByEvent(`onCommand:${command}`); return this.api.commands.executeCommand(command, ...args); }
    updateWorkspaceState(event, payload) {
      if (event === 'window.onDidChangeActiveTextEditor') this._activeEditor = payload;
      if (event === 'window.onDidChangeVisibleTextEditors') this._visibleEditors = asArray(payload);
      if (event === 'window.onDidChangeActiveTerminal') this._activeTerminal = payload;
      if (event === 'window.tabGroups.onDidChangeTabs' && payload && payload.all) this._tabGroups = payload.all;
      if (event === 'window.tabGroups.onDidChangeTabGroups' && payload && payload.activeTabGroup) this._activeTabGroup = payload.activeTabGroup;
      return this._eventEmitter(event).fire(payload);
    }
    async dispose() {
      for (const id of [...this.extensions.keys()]) await this.deactivate(id).catch(noop);
      if (this.bridge) this.bridge.dispose();
      for (const input of [...this.quickInputs.values()]) { try { await input.dispose(); } catch (_) {} }
      for (const emitter of this._eventEmitters.values()) emitter.dispose();
      this._activationEmitter.dispose();
      if (this._removeVscodeHook) this._removeVscodeHook();
    }
    attachBridge(peer) {
      this.host.rpc = peer;
      this.bridge = new ExtensionHostBridge(this, peer);
      return this.bridge;
    }
    getCompatibilityReport() {
      const extensions = [...this.extensions.values()].map((e) => this._publicExtension(e));
      return { engine: 'CodeIDE Mobile API', version: VERSION, target: API_COMPATIBILITY_TARGET, platform: 'Android UI + Linux Extension Host', extensions, capabilities: clone(API_CAPABILITIES), contributionPoints: [...CONTRIBUTION_POINTS], providers: [...this.providers.values()].map((p) => ({ key: p.key, type: p.type, id: p.id, owner: p.owner })), limitations: [
        'Not a drop-in replacement for every VS Code API or proposed API.',
        'The host app must implement the fs, ui, terminal, permissions and optional browser adapters.',
        'A Node extension needs the CommonJS vscode module hook or an equivalent loader.',
        'A browser extension needs a real browser/WebWorker extension runtime.',
        'Debug adapters, native modules, desktop DOM integrations and some OS-specific APIs need dedicated adapters.',
        'Running extension code in the same Linux account is not a security sandbox.'
      ] };
    }
    getMobileContributions(id) { const ext = this.extensions.get(id); return ext ? clone(ext.mobileContributions) : undefined; }
    setDeviceProfile(device) { this.options.device = device; for (const ext of this.extensions.values()) ext.mobileContributions = this.layoutTranslator.translateContributions(ext.manifest.contributes || {}, device); return [...this.extensions.values()].map((e) => ({ id: e.id, contributions: e.mobileContributions })); }
  }

  class ExtensionHostBridge {
    constructor(runtime, peer) {
      if (!(peer instanceof RpcPeer)) throw new TypeError('ExtensionHostBridge requires an RpcPeer');
      this.runtime = runtime; this.peer = peer; this.disposables = [];
      this.disposables.push(peer.handle('extension.command.execute', ({ command, args = [] } = {}) => runtime.invokeCommand(command, ...args)));
      this.disposables.push(peer.handle('extension.provider.invoke', ({ key, method, args = [] } = {}) => runtime.invokeProvider(key, method, args)));
      this.disposables.push(peer.handle('extension.activate', ({ id } = {}) => runtime.activate(id)));
      this.disposables.push(peer.handle('extension.deactivate', ({ id } = {}) => runtime.deactivate(id)));
      this.disposables.push(peer.handle('extension.activationEvent', ({ event } = {}) => runtime.activateByEvent(event)));
      this.disposables.push(peer.handle('extension.compatibilityReport', () => runtime.getCompatibilityReport()));
      this.disposables.push(peer.handle('extension.setDeviceProfile', ({ device } = {}) => runtime.setDeviceProfile(device || {})));
      this.disposables.push(peer.handle('extension.workspaceEvent', ({ event, payload } = {}) => runtime.updateWorkspaceState(event, payload)));
      this.disposables.push(peer.handle('extension.quickInputEvent', ({ id, event, payload } = {}) => runtime.handleQuickInputEvent(id, event, payload)));
      this.disposables.push(peer.handle('extension.list', () => [...runtime.extensions.values()].map((e) => runtime._publicExtension(e))));
    }
    notifyHostReady() { this.peer.notify('extensionHost.ready', { version: VERSION, target: API_COMPATIBILITY_TARGET }); }
    dispose() { for (const d of this.disposables.splice(0)) d.dispose(); }
  }

  // ── API completion ──────────────────────────────────────────────────────────────────────────────────────────────
  // Data types and members that real extensions construct or call. Only ADDS what is missing (never overrides).
  // Data classes/enums follow the VS Code semantics; events are real emitters the host can fire; calls that need the
  // host go through host adapters. Anything else stays absent on purpose: a silent fake would hide real incompatibility.
  function installApiCompletions(api, runtime) {
    const def = (name, value) => { if (api[name] === undefined) api[name] = value; };
    const en = (name, values) => { if (api[name] === undefined) { const o = {}; for (const [k, v] of Object.entries(values)) { o[k] = v; o[v] = k; } api[name] = o; } };
    const asR = (r, a, b, c) => (r && r.start ? r : new Range(r, a, b, c));
    en('CompletionItemTag', { Deprecated: 1 }); en('CompletionTriggerKind', { Invoke: 0, TriggerCharacter: 1, TriggerForIncompleteCompletions: 2 });
    en('SymbolKind', { File: 0, Module: 1, Namespace: 2, Package: 3, Class: 4, Method: 5, Property: 6, Field: 7, Constructor: 8, Enum: 9, Interface: 10, Function: 11, Variable: 12, Constant: 13, String: 14, Number: 15, Boolean: 16, Array: 17, Object: 18, Key: 19, Null: 20, EnumMember: 21, Struct: 22, Event: 23, Operator: 24, TypeParameter: 25 });
    en('SymbolTag', { Deprecated: 1 }); en('DocumentHighlightKind', { Text: 0, Read: 1, Write: 2 }); en('TreeItemCollapsibleState', { None: 0, Collapsed: 1, Expanded: 2 });
    en('FileChangeType', { Changed: 1, Created: 2, Deleted: 3 }); en('IndentAction', { None: 0, Indent: 1, IndentOutdent: 2, Outdent: 3 }); en('OverviewRulerLane', { Left: 1, Center: 2, Right: 4, Full: 7 });
    en('DecorationRangeBehavior', { OpenOpen: 0, ClosedClosed: 1, OpenClosed: 2, ClosedOpen: 3 }); en('TextEditorSelectionChangeKind', { Keyboard: 1, Mouse: 2, Command: 3 });
    en('TaskScope', { Global: 1, Workspace: 2 }); en('TaskRevealKind', { Always: 1, Silent: 2, Never: 3 }); en('TaskPanelKind', { Shared: 1, Dedicated: 2, New: 3 });
    en('UIKind', { Desktop: 1, Web: 2 }); en('ExtensionKind', { UI: 1, Workspace: 2 }); en('ColorThemeKind', { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 });
    en('InlayHintKind', { Type: 1, Parameter: 2 }); en('FoldingRangeKind', { Comment: 1, Imports: 2, Region: 3 }); en('CodeActionTriggerKind', { Invoke: 1, Automatic: 2 });
    en('SignatureHelpTriggerKind', { Invoke: 1, TriggerCharacter: 2, ContentChange: 3 }); en('TerminalExitReason', { Unknown: 0, Shutdown: 1, Process: 2, User: 3, Extension: 4 });
    en('DebugConsoleMode', { Separate: 0, MergeWithParent: 1 }); en('InlineCompletionTriggerKind', { Invoke: 0, Automatic: 1 }); en('LanguageStatusSeverity', { Information: 0, Warning: 1, Error: 2 });
    en('NotebookCellKind', { Markup: 1, Code: 2 }); en('LanguageModelChatMessageRole', { User: 1, Assistant: 2 }); en('TextEditorLineNumbersStyle', { Off: 0, On: 1, Relative: 2 });
    en('TextEditorCursorStyle', { Line: 1, Block: 2, Underline: 3, LineThin: 4, BlockOutline: 5, UnderlineThin: 6 });

    class ThemeIcon { constructor(id, color) { this.id = String(id); this.color = color; } }
    ThemeIcon.File = new ThemeIcon('file'); ThemeIcon.Folder = new ThemeIcon('folder'); def('ThemeIcon', ThemeIcon);
    class CancellationError extends Error { constructor() { super('Canceled'); this.name = 'Canceled'; } } def('CancellationError', CancellationError);
    class CodeActionKind { constructor(value) { this.value = String(value); }
      append(part) { return new CodeActionKind(this.value ? `${this.value}.${part}` : String(part)); }
      intersects(o) { return this.contains(o) || o.contains(this); }
      contains(o) { return this.value === o.value || o.value.startsWith(`${this.value}.`); } }
    for (const [k, v] of Object.entries({ Empty: '', QuickFix: 'quickfix', Refactor: 'refactor', RefactorExtract: 'refactor.extract', RefactorInline: 'refactor.inline', RefactorMove: 'refactor.move', RefactorRewrite: 'refactor.rewrite', Source: 'source', SourceOrganizeImports: 'source.organizeImports', SourceFixAll: 'source.fixAll', Notebook: 'notebook' })) CodeActionKind[k] = new CodeActionKind(v);
    def('CodeActionKind', CodeActionKind);
    def('CodeAction', class CodeAction { constructor(title, kind) { this.title = title; this.kind = kind; } });
    def('CodeLens', class CodeLens { constructor(range, command) { this.range = range; this.command = command; } get isResolved() { return !!this.command; } });
    def('DocumentLink', class DocumentLink { constructor(range, target) { this.range = range; this.target = target; } });
    def('DocumentHighlight', class DocumentHighlight { constructor(range, kind) { this.range = range; this.kind = kind === undefined ? 0 : kind; } });
    def('Hover', class Hover { constructor(contents, range) { this.contents = Array.isArray(contents) ? contents : [contents]; this.range = range; } });
    def('DocumentSymbol', class DocumentSymbol { constructor(name, detail, kind, range, selectionRange) { this.name = name; this.detail = detail; this.kind = kind; this.range = range; this.selectionRange = selectionRange; this.children = []; this.tags = []; } });
    def('SymbolInformation', class SymbolInformation { constructor(name, kind, a, b, c) { this.name = name; this.kind = kind; this.tags = []; if (a && a.start) { this.location = new Location(b, a); this.containerName = c || ''; } else { this.containerName = a || ''; this.location = b; } } });
    def('SignatureHelp', class SignatureHelp { constructor() { this.signatures = []; this.activeSignature = 0; this.activeParameter = 0; } });
    def('SignatureInformation', class SignatureInformation { constructor(label, documentation) { this.label = label; this.documentation = documentation; this.parameters = []; } });
    def('ParameterInformation', class ParameterInformation { constructor(label, documentation) { this.label = label; this.documentation = documentation; } });
    class SemanticTokensLegend { constructor(tokenTypes, tokenModifiers = []) { this.tokenTypes = tokenTypes; this.tokenModifiers = tokenModifiers; } } def('SemanticTokensLegend', SemanticTokensLegend);
    class SemanticTokens { constructor(data, resultId) { this.resultId = resultId; this.data = data; } } def('SemanticTokens', SemanticTokens);
    def('SemanticTokensBuilder', class SemanticTokensBuilder {
      constructor(legend) { this._legend = legend; this._data = []; this._line = 0; this._char = 0; }
      push(a, b, c, d, e) {
        let line, char, length, type, mods = e;
        if (typeof a === 'number') { line = a; char = b; length = c; type = d; } else { const r = asR(a); line = r.start.line; char = r.start.character; length = r.end.character - r.start.character; type = b; mods = c; }
        if (typeof type === 'string') type = Math.max(0, this._legend ? this._legend.tokenTypes.indexOf(type) : 0);
        let bits = 0; if (Array.isArray(mods)) { for (const m of mods) { const i = this._legend ? this._legend.tokenModifiers.indexOf(m) : -1; if (i >= 0) bits |= (1 << i); } } else if (typeof mods === 'number') bits = mods;
        const dl = line - this._line, dc = dl === 0 ? char - this._char : char; this._data.push(dl, dc, length, type, bits); this._line = line; this._char = char;
      }
      build(resultId) { return new SemanticTokens(Uint32Array.from(this._data), resultId); } });
    def('Color', class Color { constructor(red, green, blue, alpha) { this.red = red; this.green = green; this.blue = blue; this.alpha = alpha; } });
    def('ColorInformation', class ColorInformation { constructor(range, color) { this.range = range; this.color = color; } });
    def('ColorPresentation', class ColorPresentation { constructor(label) { this.label = label; } });
    def('FoldingRange', class FoldingRange { constructor(start, end, kind) { this.start = start; this.end = end; this.kind = kind; } });
    def('SelectionRange', class SelectionRange { constructor(range, parent) { this.range = range; this.parent = parent; } });
    def('CallHierarchyItem', class CallHierarchyItem { constructor(kind, name, detail, uri, range, selectionRange) { Object.assign(this, { kind, name, detail, uri, range, selectionRange }); this.tags = []; } });
    def('TypeHierarchyItem', class TypeHierarchyItem { constructor(kind, name, detail, uri, range, selectionRange) { Object.assign(this, { kind, name, detail, uri, range, selectionRange }); this.tags = []; } });
    def('InlayHint', class InlayHint { constructor(position, label, kind) { this.position = position; this.label = label; this.kind = kind; } });
    def('InlayHintLabelPart', class InlayHintLabelPart { constructor(value) { this.value = value; } });
    def('InlineCompletionItem', class InlineCompletionItem { constructor(insertText, range, command) { this.insertText = insertText; this.range = range; this.command = command; } });
    def('InlineCompletionList', class InlineCompletionList { constructor(items) { this.items = items; } });
    class FileSystemError extends Error { constructor(messageOrUri) { super(typeof messageOrUri === 'string' ? messageOrUri : String(messageOrUri)); this.name = 'FileSystemError'; this.code = 'Unknown'; } }
    for (const code of ['FileNotFound', 'FileExists', 'FileNotADirectory', 'FileIsADirectory', 'NoPermissions', 'Unavailable']) FileSystemError[code] = (m) => { const e = new FileSystemError(m); e.code = code; e.name = `${code} (FileSystemError)`; return e; };
    def('FileSystemError', FileSystemError);
    def('FileDecoration', class FileDecoration { constructor(badge, tooltip, color) { this.badge = badge; this.tooltip = tooltip; this.color = color; } });
    def('TreeItem', class TreeItem { constructor(labelOrUri, collapsibleState = 0) { if (labelOrUri && typeof labelOrUri === 'object' && labelOrUri.scheme !== undefined) this.resourceUri = labelOrUri; else this.label = labelOrUri; this.collapsibleState = collapsibleState; } });
    class TaskGroup { constructor(id, label) { this.id = id; this._label = label; } } TaskGroup.Clean = new TaskGroup('clean', 'Clean'); TaskGroup.Build = new TaskGroup('build', 'Build'); TaskGroup.Rebuild = new TaskGroup('rebuild', 'Rebuild'); TaskGroup.Test = new TaskGroup('test', 'Test'); def('TaskGroup', TaskGroup);
    def('ShellExecution', class ShellExecution { constructor(cmd, a, b) { if (Array.isArray(a)) { this.command = cmd; this.args = a; this.options = b; } else { this.commandLine = cmd; this.options = a; } } });
    def('ProcessExecution', class ProcessExecution { constructor(process, args, options) { this.process = process; this.args = Array.isArray(args) ? args : []; this.options = Array.isArray(args) ? options : args; } });
    def('CustomExecution', class CustomExecution { constructor(callback) { this.callback = callback; } });
    def('Task', class Task { constructor(definition, scope, name, source, execution, problemMatchers) { this.definition = definition; this.scope = scope; this.name = name; this.source = source; this.execution = execution; this.problemMatchers = problemMatchers || []; this.isBackground = false; } });
    def('DebugAdapterExecutable', class DebugAdapterExecutable { constructor(command, args = [], options) { this.command = command; this.args = args; this.options = options; } });
    def('DebugAdapterServer', class DebugAdapterServer { constructor(port, host) { this.port = port; this.host = host; } });
    def('DebugAdapterInlineImplementation', class DebugAdapterInlineImplementation { constructor(implementation) { this.implementation = implementation; } });
    let bpId = 0; class Breakpoint { constructor(enabled, condition, hitCondition, logMessage) { this.id = `bp-${++bpId}`; this.enabled = enabled !== false; this.condition = condition; this.hitCondition = hitCondition; this.logMessage = logMessage; } }
    def('SourceBreakpoint', class SourceBreakpoint extends Breakpoint { constructor(location, enabled, condition, hitCondition, logMessage) { super(enabled, condition, hitCondition, logMessage); this.location = location; } });
    def('FunctionBreakpoint', class FunctionBreakpoint extends Breakpoint { constructor(functionName, enabled, condition, hitCondition, logMessage) { super(enabled, condition, hitCondition, logMessage); this.functionName = functionName; } });
    def('RelativePattern', class RelativePattern { constructor(base, pattern) { this.baseUri = typeof base === 'string' ? Uri.file(base) : base && base.uri ? base.uri : base; this.base = typeof base === 'string' ? base : this.baseUri.fsPath || this.baseUri.path; this.pattern = pattern; } });
    class DataTransferItem { constructor(value) { this.value = value; } asString() { return Promise.resolve(String(this.value)); } asFile() { return undefined; } } def('DataTransferItem', DataTransferItem);
    def('DataTransfer', class DataTransfer { constructor() { this._m = new Map(); } get(m) { return this._m.get(String(m).toLowerCase()); } set(m, i) { this._m.set(String(m).toLowerCase(), i); } forEach(cb, t) { for (const [k, v] of this._m) cb.call(t, v, k, this); } [Symbol.iterator]() { return this._m.entries(); } });
    def('TerminalLink', class TerminalLink { constructor(startIndex, length, tooltip) { this.startIndex = startIndex; this.length = length; this.tooltip = tooltip; } });
    def('TerminalProfile', class TerminalProfile { constructor(options) { this.options = options; } });
    class QuickInputButtons {} QuickInputButtons.Back = { iconPath: new api.ThemeIcon('arrow-left'), tooltip: 'Back' }; def('QuickInputButtons', QuickInputButtons);
    class LanguageModelTextPart { constructor(value) { this.value = value; } } def('LanguageModelTextPart', LanguageModelTextPart);
    class LanguageModelChatMessage { constructor(role, content, name) { this.role = role; this.content = typeof content === 'string' ? [new LanguageModelTextPart(content)] : content; this.name = name; } static User(c, n) { return new LanguageModelChatMessage(1, c, n); } static Assistant(c, n) { return new LanguageModelChatMessage(2, c, n); } } def('LanguageModelChatMessage', LanguageModelChatMessage);
    def('EvaluatableExpression', class EvaluatableExpression { constructor(range, expression) { this.range = range; this.expression = expression; } });
    def('InlineValueText', class InlineValueText { constructor(range, text) { this.range = range; this.text = text; } });
    def('InlineValueVariableLookup', class InlineValueVariableLookup { constructor(range, variableName, caseSensitiveLookup = true) { this.range = range; this.variableName = variableName; this.caseSensitiveLookup = caseSensitiveLookup; } });
    def('InlineValueEvaluatableExpression', class InlineValueEvaluatableExpression { constructor(range, expression) { this.range = range; this.expression = expression; } });
    def('LinkedEditingRanges', class LinkedEditingRanges { constructor(ranges, wordPattern) { this.ranges = ranges; this.wordPattern = wordPattern; } });
    def('NotebookRange', class NotebookRange { constructor(start, end) { if (start < 0 || end < 0) throw new RangeError('range must be non-negative'); this.start = Math.min(start, end); this.end = Math.max(start, end); } get isEmpty() { return this.start === this.end; } with(c = {}) { return new api.NotebookRange(c.start === undefined ? this.start : c.start, c.end === undefined ? this.end : c.end); } });
    def('NotebookCellData', class NotebookCellData { constructor(kind, value, languageId) { this.kind = kind; this.value = value; this.languageId = languageId; this.outputs = []; } });
    def('NotebookData', class NotebookData { constructor(cells) { this.cells = cells; } });

    // ── members of namespaces ──
    const addMember = (nsName, key, descriptor) => { const o = api[nsName]; if (!o || key in o) return; Object.defineProperty(o, key, { configurable: true, enumerable: true, ...descriptor }); };
    const method = (n, k, fn) => addMember(n, k, { value: fn, writable: true });
    const getter = (n, k, fn) => addMember(n, k, { get: fn });
    const event = (n, k) => method(n, k, runtime._eventEmitter(`${n}.${k}`).event);
    const hostOrDefault = async (domain, name, payload, fallback) => { try { return await runtime._hostCall(domain, name, payload); } catch (e) { if (e instanceof CapabilityUnavailableError) return fallback; throw e; } };
    event('window', 'onDidChangeWindowState'); for (const k of ['onDidCreateFiles', 'onDidDeleteFiles', 'onDidRenameFiles', 'onDidGrantWorkspaceTrust']) event('workspace', k);
    event('env', 'onDidChangeShell'); event('env', 'onDidChangeTelemetryEnabled');
    // ── v0.4.4: huecos medidos con extensiones reales (Python, Java): lo que pide vscode-languageclient y compañía ──
    for (const k of ['onWillCreateFiles', 'onWillDeleteFiles', 'onWillRenameFiles', 'onDidOpenNotebookDocument', 'onDidChangeNotebookDocument', 'onDidSaveNotebookDocument', 'onDidCloseNotebookDocument']) event('workspace', k);
    for (const k of ['onDidChangeTextEditorOptions', 'onDidChangeTextEditorViewColumn', 'onDidChangeTerminalState', 'onDidChangeTerminalShellIntegration', 'onDidStartTerminalShellExecution', 'onDidEndTerminalShellExecution']) event('window', k);
    event('debug', 'onDidReceiveDebugSessionCustomEvent');
    getter('workspace', 'workspaceFile', () => undefined);
    method('workspace', 'openNotebookDocument', (target, content) => runtime._hostCall('workspace', 'openNotebookDocument', { target, content }));
    method('languages', 'registerInlineValuesProvider', (selector, provider) => runtime._registerProvider('inlineValues', `inline-values-${runtime._providerCounter + 1}`, provider, { selector }));
    method('languages', 'registerLinkedEditingRangeProvider', (selector, provider) => runtime._registerProvider('linkedEditingRange', `linked-editing-${runtime._providerCounter + 1}`, provider, { selector }));
    method('languages', 'registerDocumentPasteEditProvider', (selector, provider, metadata) => runtime._registerProvider('documentPasteEdit', `document-paste-${runtime._providerCounter + 1}`, provider, { selector, metadata }));
    def('TabInputText', class TabInputText { constructor(uri) { this.uri = uri; } });
    def('TabInputTextDiff', class TabInputTextDiff { constructor(original, modified) { this.original = original; this.modified = modified; } });
    def('TabInputCustom', class TabInputCustom { constructor(uri, viewType) { this.uri = uri; this.viewType = viewType; } });
    def('TabInputWebview', class TabInputWebview { constructor(viewType) { this.viewType = viewType; } });
    def('TabInputNotebook', class TabInputNotebook { constructor(uri, notebookType) { this.uri = uri; this.notebookType = notebookType; } });
    def('TabInputNotebookDiff', class TabInputNotebookDiff { constructor(original, modified, notebookType) { this.original = original; this.modified = modified; this.notebookType = notebookType; } });
    def('TabInputTerminal', class TabInputTerminal {});
    def('TestTag', TestTag); def('TestRunRequest', TestRunRequest);
    def('TestRunProfileKind', Object.freeze({ Run: 1, Debug: 2, Coverage: 3, 1: 'Run', 2: 'Debug', 3: 'Coverage' }));
    def('TestMessage', class TestMessage { constructor(message) { this.message = message; } static diff(message, expected, actual) { const m = new TestMessage(message); m.expectedOutput = expected; m.actualOutput = actual; return m; } });
    def('LanguageModelTextPart', class LanguageModelTextPart { constructor(value) { this.value = value; } });
    def('LanguageModelToolResult', class LanguageModelToolResult { constructor(content) { this.content = content; } });
    method('window', 'showWorkspaceFolderPick', (o) => runtime._hostCall('ui', 'showWorkspaceFolderPick', o));
    method('window', 'showNotebookDocument', (d, o) => runtime._hostCall('ui', 'showNotebookDocument', { document: d, options: o }));
    getter('workspace', 'isTrusted', () => runtime.options.workspaceTrusted === true); getter('workspace', 'notebookDocuments', () => []);
    method('workspace', 'findFiles', async (include, exclude, maxResults) => { const list = await hostOrDefault('workspace', 'findFiles', { include: typeof include === 'string' ? include : include && include.pattern, exclude: typeof exclude === 'string' ? exclude : exclude && exclude.pattern, maxResults }, []); return (list || []).map((u) => Uri.parse(u)); });
    method('workspace', 'updateWorkspaceFolders', (start, deleteCount, ...folders) => runtime._hostCall('workspace', 'updateWorkspaceFolders', { start, deleteCount, folders }));
    const reg = (type, id, handler, meta) => runtime._registerProvider(type, id, handler, meta);
    method('languages', 'registerWorkspaceSymbolProvider', (provider) => reg('workspaceSymbol', 'workspace-symbol', provider));
    method('languages', 'registerOnTypeFormattingEditProvider', (selector, provider, first, ...more) => reg('onTypeFormatting', 'on-type-formatting', provider, { selector, triggerCharacters: [first, ...more] }));
    method('languages', 'setTextDocumentLanguage', (doc, languageId) => runtime._hostCall('languages', 'setTextDocumentLanguage', { uri: doc && doc.uri && String(doc.uri), languageId }));
    const globRe = (g) => { const src = String(g); let out = '', depth = 0, bal = 0, braces = true; for (const c of src) { if (c === '{') bal++; else if (c === '}') { bal--; if (bal < 0) braces = false; } } if (bal !== 0) braces = false; for (let i = 0; i < src.length; i++) { const ch = src[i]; if (braces && ch === '{') { depth++; out += '(?:'; } else if (braces && ch === '}') { depth--; out += ')'; } else if (braces && ch === ',' && depth > 0) out += '|'; else if (ch === '*') { if (src[i + 1] === '*') { if (src[i + 2] === '/') { out += '(?:.*/)?'; i += 2; } else { out += '.*'; i += 1; } } else out += '[^/]*'; } else if (ch === '?') out += '[^/]'; else out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&'); } return new RegExp('^' + out + '$'); };
    method('languages', 'match', (selector, doc) => {
      if (!doc) return 0; let best = 0;
      for (const s of (Array.isArray(selector) ? selector : [selector])) {
        if (typeof s === 'string') { best = Math.max(best, s === '*' ? 5 : s === doc.languageId ? 10 : 0); continue; }
        if (!s) continue; let score = 0, bad = false;
        if (s.language) { if (s.language === '*') score = Math.max(score, 5); else if (s.language === doc.languageId) score = 10; else bad = true; }
        if (s.scheme) { const sc = doc.uri && doc.uri.scheme; if (s.scheme === '*') score = Math.max(score, 5); else if (s.scheme === sc) score = 10; else bad = true; }
        if (s.pattern) { const g = typeof s.pattern === 'string' ? s.pattern : s.pattern.pattern; const p = String((doc.uri && (doc.uri.path || doc.uri.fsPath)) || ''); if (g === '**' || g === '**/*') score = Math.max(score, 5); else if (globRe(g).test(p) || globRe('**/' + g).test(p)) score = 10; else bad = true; }
        if (!bad) best = Math.max(best, score);
      } return best; });
    method('languages', 'createLanguageStatusItem', (id, selector) => { const item = { id, selector, name: undefined, text: '', detail: undefined, severity: 0, command: undefined, busy: false, accessibilityInformation: undefined, dispose() { Promise.resolve(runtime._hostCall('ui', 'disposeLanguageStatus', { id })).catch(noop); } }; return item; });
    getter('env', 'appHost', () => 'codeide-mobile'); addMember('env', 'remoteName', { value: undefined, writable: true });
    getter('env', 'isTelemetryEnabled', () => false); getter('env', 'isNewAppInstall', () => false);
    method('env', 'createTelemetryLogger', () => ({ logUsage() {}, logError() {}, dispose() {}, isUsageEnabled: false, isErrorsEnabled: false, onDidChangeEnableStates: runtime._eventEmitter('env.telemetryLogger').event }));
    getter('debug', 'activeDebugConsole', () => ({ append(v) { Promise.resolve(runtime._hostCall('ui', 'debugConsole', { value: String(v) })).catch(noop); }, appendLine(v) { this.append(`${v}\n`); } }));
    getter('tasks', 'taskExecutions', () => []);
  }

  // Closes the classic escape route of node:vm: reaching the HOST Function constructor through any host object
  // (e.g. Buffer.constructor.constructor('return process')()). Applied once, process-wide, so the Extension Host must be a
  // DEDICATED process (it is meant to be). Disable with options.hardenHostRealm = false only if you know why.
  function hardenHostRealm() {
    if (hardenHostRealm.done) return;
    const block = function () { throw new CodeIDEError('Dynamic code generation is blocked in the sandbox', 'BLOCKED'); };
    for (const f of [Function.prototype, Object.getPrototypeOf(async function () {}), Object.getPrototypeOf(function* () {}), Object.getPrototypeOf(async function* () {})]) {
      try { Object.defineProperty(f, 'constructor', { value: block, writable: false, configurable: false }); } catch (_) {}
    }
    hardenHostRealm.done = true;
  }

  function installVscodeModuleHook(api) {
    const Module = require('module');
    if (Module.__codeideVscodeHook) { Module.__codeideVscodeHook.api = api; return Module.__codeideVscodeHook.dispose; }
    const originalLoad = Module._load;
    const hook = { api, originalLoad, dispose: null };
    Module._load = function (request, parent, isMain) {
      if (request === 'vscode') return hook.api;
      return originalLoad.call(this, request, parent, isMain);
    };
    hook.dispose = () => { if (Module._load === hookedLoad) Module._load = originalLoad; delete Module.__codeideVscodeHook; };
    const hookedLoad = Module._load;
    Module.__codeideVscodeHook = hook;
    return hook.dispose;
  }

  function createHostContract() {
    return {
      fs: ['stat','readDirectory','createDirectory','readFile','writeFile','delete','rename','copy'],
      ui: ['showMessage','showQuickPick','showInputBox','showQuickInput','updateQuickInput','hideQuickInput','disposeQuickInput','showOpenDialog','showSaveDialog','showTextDocument','applyContributions','removeContributions','createWebviewPanel','webviewSetHtml','webviewPostMessage','webviewReveal','webviewDispose','createTreeView','treeReveal','treeDispose','outputChannel','statusBarItem','setStatusBarMessage'],
      terminal: ['create','sendText','show','hide','dispose'],
      permissions: ['request'],
      browserExtensions: ['activate','deactivate'],
      tasks: ['executeTask','fetchTasks'], debug: ['startDebugging','stopDebugging'],
      env: ['openExternal','clipboardReadText','clipboardWriteText','asExternalUri'],
      chat: ['registerParticipant'], lm: ['selectChatModels'], comments: ['createCommentController'], tests: ['createTestController'], extensions: ['extractVsix']
    };
  }

  function validateHost(host = {}) {
    const contract = createHostContract(); const missing = [];
    for (const [domain, methods] of Object.entries(contract)) {
      if (['permissions','browserExtensions','chat','lm','comments','tests','extensions'].includes(domain)) continue;
      if (!host[domain]) { missing.push(`${domain} adapter`); continue; }
      for (const method of methods) {
        if (domain === 'ui' && ['applyContributions','removeContributions'].includes(method)) continue;
        if (domain === 'fs' && !['stat','readDirectory','readFile','writeFile'].includes(method)) continue;
        if (!isFn(host[domain][method])) missing.push(`${domain}.${method}`);
      }
    }
    return { valid: missing.length === 0, missing, contract };
  }

  function runSelfTests() {
    const results = [];
    const test = (name, fn) => { try { fn(); results.push({ name, passed: true }); } catch (e) { results.push({ name, passed: false, error: e.message }); } };
    test('Uri parses and serializes file URIs', () => { const u = Uri.parse('file:///storage/emulated/0/project/main.js'); if (u.scheme !== 'file' || !u.path.endsWith('main.js')) throw new Error('URI parse failed'); });
    test('Position ordering', () => { if (!new Position(1, 0).isAfter(new Position(0, 8))) throw new Error('Position ordering failed'); });
    test('Range normalizes reversed endpoints', () => { const r = new Range(4, 3, 2, 1); if (r.start.line !== 2 || r.end.line !== 4) throw new Error('Range normalization failed'); });
    test('Emitter disposes listeners', () => { const e = new Emitter(); let n = 0; const d = e.event(() => n++); e.fire(1); d.dispose(); e.fire(2); if (n !== 1) throw new Error('Emitter failed'); });
    test('Mobile layout classifies phone and tablet', () => { const t = new MobileLayoutTranslator(); if (t.classify({ width: 390, height: 840 }).kind !== 'phone') throw new Error('Phone classification failed'); if (t.classify({ width: 1200, height: 800 }).kind !== 'tablet') throw new Error('Tablet classification failed'); });
    test('Contribution translator preserves unrecognized contributions', () => { const t = new MobileLayoutTranslator(); const r = t.translateContributions({ commands: [{ command: 'x', title: 'X' }], imaginaryNewPoint: [{ id: 1 }] }, { width: 390, height: 840 }); if (!r.custom.imaginaryNewPoint || r.commandGroups[0].id !== 'x') throw new Error('Contribution preservation failed'); });
    test('QuickInput emits translated mobile input events', () => { const mock = { _providerCounter: 0, quickInputs: new Map(), currentExtensionId: () => 'self-test', _hostCall: async () => undefined }; const quick = new QuickInputController(mock, 'quickPick'); let received = ''; quick.onDidChangeValue((v) => { received = v; }); quick._receive('changeValue', { value: 'code' }); if (received !== 'code') throw new Error('QuickInput event failed'); quick.dispose(); });
    test('All official contribution point names are represented', () => { for (const name of ['notebookRenderer','problemPatterns','semanticTokenTypes','viewsWelcome']) if (!CONTRIBUTION_POINTS.includes(name)) throw new Error(`Missing contribution point: ${name}`); });
    test('Path traversal guard', () => { if (pathInside('/extensions/demo', '/extensions/demo/../outside')) throw new Error('Path traversal was not blocked'); });
    return { passed: results.filter((r) => r.passed).length, failed: results.filter((r) => !r.passed).length, results };
  }

  async function runAsyncSelfTests() {
    const fs = require('fs'); const os = require('os'); const path = require('path');
    const results = [];
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'codeide-mobile-api-'));
    let runtime;
    const record = (name, passed, error) => results.push({ name, passed, ...(error ? { error: error.message || String(error) } : {}) });
    try {
      const extensionPath = path.join(temp, 'sample-extension'); fs.mkdirSync(extensionPath, { recursive: true });
      fs.writeFileSync(path.join(extensionPath, 'package.json'), JSON.stringify({ name: 'sample', publisher: 'codeide-test', version: '1.0.0', engines: { vscode: '^1.90.0' }, main: './extension.js', activationEvents: ['onStartupFinished'], contributes: { commands: [{ command: 'sample.hello', title: 'Hello' }] } }));
      fs.writeFileSync(path.join(extensionPath, 'extension.js'), "const vscode = require('vscode'); exports.activate = function(ctx) { ctx.subscriptions.push(vscode.commands.registerCommand('sample.hello', () => 'ok')); return { active: true }; };");
      const terminalCalls = [];
      runtime = new ExtensionRuntime({ storagePath: path.join(temp, 'state'), allowUnsafeInProcessExtensions: true, host: {
        permissions: { request: async () => true },
        ui: { applyContributions: async () => undefined },
        terminal: { create: async () => ({ id: 'test-terminal', processId: 7 }), sendText: async (p) => terminalCalls.push(p), show: async () => undefined, hide: async () => undefined, dispose: async () => undefined }
      } });
      const installed = await runtime.installFromDirectory(extensionPath, { device: { width: 390, height: 840 } });
      await runtime.start();
      const commandResult = await runtime.invokeCommand('sample.hello');
      record("CommonJS extension activation and require(\'vscode\') shim", installed.id === 'codeide-test.sample' && commandResult === 'ok');
      const terminal = await runtime.withExtension(installed.id, () => runtime.api.window.createTerminal({ name: 'Test terminal' }));
      const syncTerminal = terminal && typeof terminal.then !== 'function';
      await terminal.sendText('pwd');
      record('Linux terminal adapter returns a synchronous Terminal handle', syncTerminal && terminalCalls.length === 1 && terminalCalls[0].text === 'pwd');
      record('Phone contribution layout is translated', installed.mobileContributions.layout.editorGroups === 'tabbed-single-pane');
    } catch (error) { record('Extension runtime integration', false, error); }
    finally { if (runtime) runtime._removeVscodeHook(); try { fs.rmSync(temp, { recursive: true, force: true }); } catch (_) {} }
    let left, right;
    try {
      const leftTransport = { send: (m) => setImmediate(() => right.receive(m)), onMessage: () => new Disposable() };
      const rightTransport = { send: (m) => setImmediate(() => left.receive(m)), onMessage: () => new Disposable() };
      left = new RpcPeer(leftTransport); right = new RpcPeer(rightTransport); right.handle('test.sum', ({ a, b }) => a + b);
      const value = await left.request('test.sum', { a: 20, b: 22 }); record('JSON-RPC request/response bridge', value === 42);
    } catch (error) { record('JSON-RPC request/response bridge', false, error); }
    finally { if (left) left.dispose(); if (right) right.dispose(); }
    return { passed: results.filter((r) => r.passed).length, failed: results.filter((r) => !r.passed).length, results };
  }

  return {
    VERSION, API_COMPATIBILITY_TARGET, CodeIDEError, CapabilityUnavailableError, PermissionDeniedError,
    Disposable, RpcPeer, createProcessTransport, ExtensionHostBridge, Emitter, CancellationToken, CancellationTokenSource, Uri, Position, Range, Selection, Location,
    MarkdownString, SnippetString, ThemeColor, TextEdit, WorkspaceEdit, Diagnostic, DiagnosticRelatedInformation,
    CompletionItem, CompletionList, DiagnosticCollection, QuickInputController, MobileLayoutTranslator, ExtensionRuntime,
    installVscodeModuleHook, hardenHostRealm, createHostContract, validateHost, runSelfTests, runAsyncSelfTests, sha256Pure,
    CONTRIBUTION_POINTS: [...CONTRIBUTION_POINTS], API_CAPABILITIES: clone(API_CAPABILITIES), enums: clone(enums)
  };
});

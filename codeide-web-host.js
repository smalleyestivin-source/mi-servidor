/*
 * CodeIDE Web Host — vive en la PÁGINA (WebView de Capacitor o navegador). Sin dependencias.
 * ---------------------------------------------------------------------------
 *   unzip / readPackage   lee un .vsix o .zip de forma segura (CRC, tope de tamaño, sin rutas con ../, anti "bomba zip")
 *   createMemoryStore / createIndexedDbStore   dónde se guardan los plugins instalados (en el propio dispositivo)
 *   createBrowserJail     jaula = iframe sin permisos (sandbox + CSP sin red) que contiene UN Worker por plugin
 *   createWebHost         instala, arranca, supervisa y detiene plugins; decide qué llamadas del plugin atiende
 *   createBrowserUi       paneles web de los plugins en iframes aislados + mensajes del IDE
 *   inlineResources / buildPanelDoc   imágenes del plugin dentro del panel (sin red) y documento seguro del panel
 *
 * Todo lo que llega de un Worker se trata como NO confiable: la identidad del plugin la fija la jaula (nunca el mensaje),
 * cada llamada se valida, hay límite de frecuencia y de tamaño, y un vigilante mata al plugin que se cuelga.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CodeIDEWebHost = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MB = 1024 * 1024;
  class HostError extends Error { constructor(message, code) { super(message); this.name = 'HostError'; this.code = code || 'HOST_ERROR'; } }
  const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

  // ───────────────────────── ZIP / VSIX ─────────────────────────
  const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  const safeEntry = (n) => n.length > 0 && n.length <= 300 && !n.startsWith('/') && !n.includes('\\') && !n.includes('\0') && !/^[a-zA-Z]:/.test(n) && !n.split('/').some((p) => p === '..');
  async function browserInflate(raw, max) { // deflate sin cabecera, con tope de salida
    const rd = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(); const parts = []; let total = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; total += value.length; if (total > max) { try { await rd.cancel(); } catch (_) {} throw new HostError('Un archivo del paquete se expande más de lo declarado', 'ZIP_BOMB'); } parts.push(value); }
    const out = new Uint8Array(total); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
  }
  async function unzip(input, opts = {}) {
    const lim = { maxFiles: 5000, maxFileBytes: 8 * MB, maxTotalBytes: 64 * MB, ...opts }; const inflate = opts.inflate || browserInflate;
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input); const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = u8.length - 22; const stop = Math.max(0, u8.length - 65557); while (e >= stop && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < stop) throw new HostError('No es un archivo ZIP válido', 'BAD_ZIP');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); if (n > lim.maxFiles) throw new HostError('El paquete tiene demasiados archivos', 'ZIP_TOO_MANY');
    const files = {}, skipped = []; let total = 0; const dec = new TextDecoder();
    for (let i = 0; i < n; i++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw new HostError('ZIP dañado (directorio central)', 'BAD_ZIP');
      const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true), cs = dv.getUint32(p + 20, true), us = dv.getUint32(p + 24, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
      if (name.endsWith('/')) continue;
      if (flags & 1) throw new HostError('El paquete está cifrado', 'ZIP_ENCRYPTED');
      if (!safeEntry(name)) throw new HostError(`Ruta no permitida en el paquete: ${clip(name, 80)}`, 'PATH_TRAVERSAL');
      if (us > lim.maxFileBytes) { skipped.push(name); continue; }
      if (lo + 30 > u8.length || dv.getUint32(lo, true) !== 0x04034b50) throw new HostError('ZIP dañado (cabecera local)', 'BAD_ZIP');
      const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true); if (start + cs > u8.length) throw new HostError('ZIP truncado', 'BAD_ZIP');
      const raw = u8.subarray(start, start + cs); let data;
      if (us === 0 && cs <= 2) data = new Uint8Array(0); // archivo vacío (p. ej. .gitkeep)
      else if (method === 0) data = raw.slice(); else if (method === 8) { try { data = await inflate(raw, us); } catch (e) { throw e instanceof HostError ? e : new HostError(`No se pudo descomprimir ${clip(name, 60)}: ${clip(e && e.message, 100)}`, 'BAD_ZIP'); } } else throw new HostError(`Método de compresión no soportado (${method})`, 'ZIP_METHOD');
      if (data.length !== us) throw new HostError(`Tamaño inesperado en ${clip(name, 60)}`, 'BAD_ZIP');
      if (crc32(data) !== crc) throw new HostError(`CRC incorrecto en ${clip(name, 60)}: el archivo está dañado o alterado`, 'BAD_CRC');
      total += data.length; if (total > lim.maxTotalBytes) throw new HostError('El paquete descomprimido es demasiado grande', 'ZIP_TOO_BIG');
      files[name] = data;
    }
    return { files, skipped };
  }
  // Un .vsix trae todo bajo "extension/"; un .zip sencillo trae package.json en la raíz
  function readPackage(files) {
    const prefix = Object.prototype.hasOwnProperty.call(files, 'extension/package.json') ? 'extension/' : Object.prototype.hasOwnProperty.call(files, 'package.json') ? '' : null;
    if (prefix === null) throw new HostError('El paquete no trae package.json', 'NO_MANIFEST');
    const out = {}; for (const [k, v] of Object.entries(files)) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
    let manifest; try { manifest = JSON.parse(new TextDecoder().decode(out['package.json']).replace(/^\uFEFF/, '')); } catch (e) { throw new HostError(`package.json inválido: ${e.message}`, 'BAD_MANIFEST'); }
    for (const k of ['name', 'publisher', 'version']) if (typeof manifest[k] !== 'string' || !manifest[k] || manifest[k].length > 100) throw new HostError(`package.json: falta "${k}"`, 'BAD_MANIFEST');
    if (!manifest.engines || typeof manifest.engines.vscode !== 'string') throw new HostError('package.json: falta engines.vscode', 'BAD_MANIFEST');
    return { files: out, manifest };
  }

  // ───────────────────────── Recursos y documento de los paneles ─────────────────────────
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', css: 'text/css', js: 'text/javascript', json: 'application/json', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', html: 'text/html', txt: 'text/plain' };
  function toBase64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); }
  // Cambia codeide-webview:///ext/<id>/ruta por data: URLs con los archivos del propio plugin (los paneles no tienen red)
  function inlineResources(html, files, pluginId, maxBytes = 8 * MB) {
    const re = new RegExp('codeide-webview:/{0,3}ext/' + pluginId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/([^"\'\\s)<>]+)', 'g'); const cache = new Map(); let used = 0;
    return String(html).replace(re, (whole, rel) => {
      let key; try { key = decodeURIComponent(rel); } catch (_) { return 'about:blank'; }
      if (cache.has(key)) return cache.get(key);
      const d = !key.split('/').includes('..') && Object.prototype.hasOwnProperty.call(files, key) ? files[key] : null; let url = 'about:blank';
      if (d && used + d.length <= maxBytes) { used += d.length; url = `data:${MIME[key.split('.').pop().toLowerCase()] || 'application/octet-stream'};base64,${toBase64(typeof d === 'string' ? new TextEncoder().encode(d) : d)}`; }
      cache.set(key, url); return url;
    });
  }
  const PANEL_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:; connect-src 'none'; form-action 'none'";
  const PANEL_BOOT = '(function(){var s;window.acquireVsCodeApi=function(){return{postMessage:function(m){parent.postMessage({__wv:1,m:m},"*")},getState:function(){return s},setState:function(v){s=v}}}})()';
  function injectHead(html, snippet) {
    html = String(html == null ? '' : html);
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (t) => t + snippet);
    if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (t) => `${t}<head>${snippet}</head>`);
    return `<head>${snippet}</head>${html}`;
  }
  function buildPanelDoc(html) { return injectHead(html, `<meta http-equiv="Content-Security-Policy" content="${PANEL_CSP}"><script>${PANEL_BOOT}<` + '/script>'); }

  // ───────────────────────── Almacenes ─────────────────────────
  function createMemoryStore() {
    const m = new Map();
    return { async get(id) { return m.get(id) || null; }, async put(rec) { m.set(rec.id, rec); }, async delete(id) { m.delete(id); }, async list() { return [...m.values()]; },
      async saveState(id, scope, data) { const r = m.get(id); if (r) r.state = { ...r.state, [scope]: data }; } };
  }
  function createIndexedDbStore(indexedDB, name = 'codeide-plugins') {
    const open = () => new Promise((ok, no) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore('plugins', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const run = async (mode, f) => { const db = await open(); try { return await new Promise((ok, no) => { const r = f(db.transaction('plugins', mode).objectStore('plugins')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); } finally { db.close(); } };
    return { get: async (id) => (await run('readonly', (s) => s.get(id))) || null, put: (rec) => run('readwrite', (s) => s.put(rec)), delete: (id) => run('readwrite', (s) => s.delete(id)), list: () => run('readonly', (s) => s.getAll()),
      async saveState(id, scope, data) { const r = await this.get(id); if (r) { r.state = { ...r.state, [scope]: data }; await this.put(r); } } };
  }

  // ───────────────────────── Jaula del navegador ─────────────────────────
  function createBrowserJail(doc, win) {
    doc = doc || document; win = win || window;
    return async function spawn({ pluginId, sources }) {
      const iframe = doc.createElement('iframe'); iframe.setAttribute('sandbox', 'allow-scripts'); iframe.setAttribute('aria-hidden', 'true'); iframe.title = `plugin ${pluginId}`; iframe.style.display = 'none';
      const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'">`;
      const text = JSON.stringify(`${sources.base}\n;\n${sources.glue}`).replace(/<\//g, '<\\/');
      const boot = `try{const w=new Worker(URL.createObjectURL(new Blob([${text}],{type:'text/javascript'})));w.onmessage=e=>parent.postMessage({__cj:1,m:e.data},'*');w.onerror=e=>parent.postMessage({__cj:1,m:{t:'log',level:'error',message:'Worker: '+e.message}},'*');addEventListener('message',e=>{if(e.source===parent&&e.data&&e.data.__cj)w.postMessage(e.data.m)})}catch(e){parent.postMessage({__cj:1,m:{t:'log',level:'error',message:'No se pudo crear el Worker: '+e.message}},'*')}`;
      iframe.srcdoc = `${csp}<script>${boot}<` + '/script>';
      let handler = null; const listener = (e) => { if (e.source === iframe.contentWindow && e.data && e.data.__cj && handler) handler(e.data.m); };
      win.addEventListener('message', listener); doc.body.appendChild(iframe);
      return { post: (m) => { if (iframe.contentWindow) iframe.contentWindow.postMessage({ __cj: 1, m }, '*'); }, onMessage: (f) => { handler = f; }, terminate: () => { handler = null; win.removeEventListener('message', listener); iframe.remove(); } };
    };
  }

  // ───────────────────────── El host ─────────────────────────
  const DEFAULTS = { maxPlugins: 200, maxPanels: 5, maxPayloadBytes: 2 * MB, maxMessageBytes: MB, callsPerSecond: 300, floodSeconds: 5, hangMs: 8000, readyTimeoutMs: 10000, callTimeoutMs: 30000, activateTimeoutMs: 25000, maxRestarts: 3 };
  function createWebHost(cfg) {
    if (!cfg || !cfg.sources || typeof cfg.spawn !== 'function') throw new TypeError('createWebHost needs { sources: { base, glue }, spawn }');
    return new WebHost(cfg);
  }
  class WebHost {
    constructor({ sources, spawn, store, ui, device, askPermission, limits, now, setTimer, clearTimer, unzipOptions, sha256 }) {
      this.sources = sources; this.spawn = spawn; this.store = store || createMemoryStore(); this.ui = ui || {}; this.device = device || null; this.askPermission = askPermission;
      this.lim = { ...DEFAULTS, ...(limits || {}) }; this.now = now || (() => Date.now()); this.setTimer = setTimer || ((f, ms) => setTimeout(f, ms)); this.clearTimer = clearTimer || ((h) => clearTimeout(h)); // no pasar setTimeout "suelto": en el navegador exige su propio this
      this.unzipOptions = unzipOptions || {};
      this.sha256 = sha256 || (async (u8) => {
        try {
          let subtle = typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle;
          if (!subtle && typeof require === 'function') subtle = require('crypto').webcrypto && require('crypto').webcrypto.subtle;
          if (!subtle) return null;
          const h = await subtle.digest('SHA-256', u8);
          return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, '0')).join('');
        } catch (_) { return null; }
      });
      this.plugins = new Map(); this.grants = new Map(); this._timer = null;
    }
    _canonicalPackageBytes(files) {
      const encoder = new TextEncoder(); const chunks = []; let total = 0;
      for (const name of Object.keys(files).sort()) {
        const pathBytes = encoder.encode(name); const data = files[name] instanceof Uint8Array ? files[name] : new Uint8Array(files[name]);
        const header = encoder.encode(`${pathBytes.length}:${data.length}:`);
        chunks.push(header, pathBytes, new Uint8Array([0]), data, new Uint8Array([10]));
        total += header.length + pathBytes.length + 1 + data.length + 1;
      }
      const out = new Uint8Array(total); let offset = 0;
      for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
      return out;
    }
    // ── instalación ──
    async install(input, options = {}) {
      let files, manifest, digest = null, skipped = [];
      if (input instanceof Uint8Array || input instanceof ArrayBuffer) {
        const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
        digest = await this.sha256(bytes);
        if (!/^[a-f0-9]{64}$/i.test(String(digest || ''))) throw new HostError('No se pudo calcular SHA-256; instalación cancelada por seguridad', 'HASH_UNAVAILABLE');
        const z = await unzip(bytes, this.unzipOptions); skipped = z.skipped; ({ files, manifest } = readPackage(z.files));
      } else if (input && typeof input === 'object') {
        ({ files, manifest } = readPackage(Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v]))));
        digest = await this.sha256(this._canonicalPackageBytes(files));
        if (!/^[a-f0-9]{64}$/i.test(String(digest || ''))) throw new HostError('No se pudo calcular SHA-256; instalación cancelada por seguridad', 'HASH_UNAVAILABLE');
      } else throw new HostError('install() espera los bytes de un .vsix/.zip o un objeto de archivos', 'BAD_INPUT');
      const id = `${manifest.publisher}.${manifest.name}`; const old = await this.store.get(id);
      if (old && !options.replace) throw new HostError(`Ya está instalado: ${id}`, 'ALREADY_INSTALLED');
      if (!old && (await this.store.list()).length >= this.lim.maxPlugins) throw new HostError('Límite de plugins instalados alcanzado', 'TOO_MANY_PLUGINS');
      if (old) await this.stop(id);
      const rec = { id, name: manifest.name, displayName: manifest.displayName || manifest.name, version: manifest.version, publisher: manifest.publisher, files, sha256: digest, installedAt: this.now(), state: old && options.keepState !== false ? old.state : { global: {}, workspace: {} }, skipped };
      await this.store.put(rec); return { id, version: rec.version, displayName: rec.displayName, sha256: digest, skippedLargeFiles: skipped };
    }
    async uninstall(id) { await this.stop(id); await this.store.delete(id); this.plugins.delete(id); return true; }
    async list() { const all = await this.store.list(); return all.map((r) => ({ id: r.id, displayName: r.displayName, version: r.version, sha256: r.sha256, state: (this.plugins.get(r.id) || {}).state || 'stopped' })); }

    // ── ciclo de vida ──
    async start(id) {
      const rec = await this.store.get(id); if (!rec) throw new HostError(`No está instalado: ${id}`, 'NOT_INSTALLED');
      const cur = this.plugins.get(id); if (cur && (cur.state === 'running' || cur.state === 'starting')) return cur.starting || { id, state: cur.state };
      const pl = { id, record: rec, state: 'starting', seq: 0, pending: new Map(), panels: new Set(), lastSeen: this.now(), win: [], flood: 0, restarts: cur ? cur.restarts : 0, ready: null, jail: null };
      this.plugins.set(id, pl);
      pl.starting = (async () => {
        try {
          pl.jail = await this.spawn({ pluginId: id, sources: this.sources });
          pl.ready = new Promise((ok, no) => { pl.readyOk = ok; pl.readyTimer = this.setTimer(() => no(new HostError('El Worker del plugin no arrancó a tiempo', 'READY_TIMEOUT')), this.lim.readyTimeoutMs); });
          pl.jail.onMessage((m) => this._fromWorker(pl, m)); await pl.ready; this.clearTimer(pl.readyTimer);
          const r = await this._call(pl, 'install', { files: rec.files, options: { replace: true }, initialState: { [id]: rec.state } }, this.lim.callTimeoutMs);
          pl.mobileContributions = r.mobileContributions;
          await this._call(pl, 'activate', { id }, this.lim.activateTimeoutMs); pl.state = 'running'; pl.lastSeen = this.now();
          if (typeof this.ui.onStarted === 'function') this.ui.onStarted({ pluginId: id, mobileContributions: pl.mobileContributions });
          return { id, state: 'running' };
        } catch (e) { this._kill(pl, 'crashed', `no pudo iniciar: ${e.message}`); throw e; }
      })();
      return pl.starting;
    }
    async stop(id) {
      const pl = this.plugins.get(id); if (!pl || !pl.jail) return false;
      if (pl.state === 'running') { try { await this._call(pl, 'deactivate', { id }, 3000); } catch (_) {} }
      this._kill(pl, 'stopped', 'detenido'); return true;
    }
    async run(id, command, args) { const pl = this._running(id); return this._call(pl, 'command', { command: clip(command, 200), args: Array.isArray(args) ? args : [] }, this.lim.callTimeoutMs); }
    async panelEvent(id, panel, event, payload) { // lo que pasa en un panel (mensaje, cierre, visibilidad) llega al plugin
      const pl = this._running(id); if (!pl.panels.has(String(panel))) throw new HostError('Ese panel no pertenece a este plugin', 'NO_PANEL');
      if (event === 'message' && JSON.stringify(payload === undefined ? null : payload).length > this.lim.maxMessageBytes) throw new HostError('Mensaje de panel demasiado grande', 'TOO_BIG');
      if (event === 'closed') pl.panels.delete(String(panel));
      return this._call(pl, 'webviewEvent', { panel: String(panel), event: String(event), payload }, 10000);
    }
    async notifyAuthChanged(id, provider) { return this._call(this._running(id), 'authChanged', { provider: String(provider) }, 5000); }
    _running(id) { const pl = this.plugins.get(id); if (!pl || pl.state !== 'running') throw new HostError(`El plugin no está en ejecución: ${id}`, 'NOT_RUNNING'); return pl; }
    metrics() { const o = {}; for (const [id, p] of this.plugins) o[id] = { state: p.state, panels: p.panels.size, restarts: p.restarts }; return o; }

    // ── vigilante ──
    startWatchdog(intervalMs = 2000) { if (this._timer) return; this._timer = setInterval(() => this.tick(), intervalMs); if (this._timer && this._timer.unref) this._timer.unref(); }
    stopWatchdog() { if (this._timer) clearInterval(this._timer); this._timer = null; }
    tick(now = this.now()) {
      for (const pl of this.plugins.values()) {
        if (pl.state !== 'running') continue;
        if (now - pl.lastSeen > this.lim.hangMs) { this._kill(pl, 'crashed', 'no responde (se colgó)'); continue; }
        this._call(pl, 'ping', {}, this.lim.hangMs).catch(() => {});
      }
    }

    // ── mensajes del Worker (NO confiables) ──
    _call(pl, method, args, timeoutMs) {
      return new Promise((ok, no) => {
        if (!pl.jail || pl.state === 'stopped' || pl.state === 'crashed') return no(new HostError('El plugin no está en ejecución', 'NOT_RUNNING'));
        const id = ++pl.seq; const t = this.setTimer(() => { if (pl.pending.delete(id)) no(new HostError(`El plugin no respondió a "${method}"`, 'WORKER_TIMEOUT')); }, timeoutMs || this.lim.callTimeoutMs);
        pl.pending.set(id, { ok, no, t }); pl.jail.post({ t: 'call', id, method, args });
      });
    }
    _fromWorker(pl, m) {
      if (!m || typeof m !== 'object' || pl.state === 'stopped' || pl.state === 'crashed') return;
      pl.lastSeen = this.now();
      switch (m.t) {
        case 'ready': if (pl.readyOk) pl.readyOk(); return;
        case 'res': { const p = pl.pending.get(m.id); if (!p) return; pl.pending.delete(m.id); this.clearTimer(p.t); if (m.ok) p.ok(m.value); else p.no(Object.assign(new HostError(clip(m.error && m.error.message, 500) || 'error del plugin', clip(m.error && m.error.code, 60) || 'PLUGIN_ERROR'))); return; }
        case 'log': if (typeof this.ui.log === 'function') { try { this.ui.log({ pluginId: pl.id, level: clip(m.level, 10), message: clip(m.message, 2000) }); } catch (_) {} } return;
        case 'hostcall': this._hostCall(pl, m); return;
        default: return; // tipos desconocidos se ignoran
      }
    }
    async _hostCall(pl, m) {
      const reply = (ok, value, error) => { if (pl.state === 'running' || pl.state === 'starting') pl.jail.post({ t: 'hostreply', id: m.id, ok, value, error }); };
      const t = this.now(); pl.win = pl.win.filter((x) => t - x < 1000); pl.win.push(t);
      if (pl.win.length > this.lim.callsPerSecond) { pl.flood++; if (pl.flood >= this.lim.floodSeconds * 4) { this._kill(pl, 'crashed', 'inundó al host con llamadas'); return; } return reply(false, undefined, { message: 'demasiadas llamadas por segundo', code: 'RATE_LIMITED' }); }
      pl.flood = Math.max(0, pl.flood - 1);
      try {
        const name = clip(m.name, 80); const payload = m.payload;
        if (payload !== undefined && JSON.stringify(payload).length > this.lim.maxPayloadBytes) throw new HostError('Llamada demasiado grande', 'TOO_BIG');
        reply(true, await this._dispatch(pl, name, payload || {}));
      } catch (e) { reply(false, undefined, { message: clip(e && e.message, 500), code: clip(e && e.code, 60) || 'HOST_ERROR' }); }
    }
    async _dispatch(pl, name, p) {
      const ui = this.ui, id = pl.id;
      switch (name) {
        case 'permissions.request': return this._permission(pl, p);
        case 'ui.createWebviewPanel': {
          if (pl.panels.size >= this.lim.maxPanels) throw new HostError('Demasiados paneles abiertos', 'TOO_MANY_PANELS');
          const panelId = clip(p.id, 120); if (!panelId) throw new HostError('Panel sin id', 'BAD_PANEL'); pl.panels.add(panelId);
          if (typeof ui.createPanel === 'function') await ui.createPanel({ pluginId: id, panelId, viewType: clip(p.viewType, 100), title: clip(p.title, 100), column: p.showOptions && p.showOptions.viewColumn, options: { enableScripts: !!(p.options && p.options.enableScripts) } });
          return true;
        }
        case 'ui.webviewSetHtml': { this._own(pl, p.id); let html = inlineResources(clip(p.html, 2 * MB), pl.record.files, id); if (this.device) html = this.device.adaptWebviewHtml(html, this.device.profile()); if (typeof ui.setPanelHtml === 'function') await ui.setPanelHtml({ pluginId: id, panelId: p.id, html }); return true; }
        case 'ui.webviewPostMessage': { this._own(pl, p.id); if (JSON.stringify(p.message === undefined ? null : p.message).length > this.lim.maxMessageBytes) throw new HostError('Mensaje demasiado grande', 'TOO_BIG'); if (typeof ui.postToPanel === 'function') await ui.postToPanel({ pluginId: id, panelId: p.id, message: p.message }); return true; }
        case 'ui.webviewReveal': this._own(pl, p.id); if (typeof ui.revealPanel === 'function') await ui.revealPanel({ pluginId: id, panelId: p.id }); return true;
        case 'ui.webviewDispose': this._own(pl, p.id); pl.panels.delete(p.id); if (typeof ui.closePanel === 'function') await ui.closePanel({ pluginId: id, panelId: p.id }); return true;
        case 'storage.save': { if (JSON.stringify(p.data === undefined ? null : p.data).length > MB) throw new HostError('Estado demasiado grande', 'TOO_BIG'); const scope = p.scope === 'global' ? 'global' : 'workspace'; await this.store.saveState(id, scope, p.data || {}); return true; }
        case 'ui.applyContributions': case 'ui.removeContributions': if (typeof ui.contributions === 'function') await ui.contributions({ pluginId: id, remove: name === 'ui.removeContributions', contributions: p.contributions }); return true;
        default: {
          if (typeof ui.hostCall === 'function') return ui.hostCall({ pluginId: id, name, payload: p }); // todo lo demás lo decide tu aplicación
          throw Object.assign(new HostError(`No disponible en este dispositivo: ${name}`, 'CAPABILITY_UNAVAILABLE'));
        }
      }
    }
    _own(pl, panelId) { if (!pl.panels.has(String(panelId))) throw new HostError('Ese panel no es de este plugin', 'NO_PANEL'); }
    async _permission(pl, req) {
      const perm = clip(req && req.permission, 60);
      const record = pl && pl.record;
      const digest = String(record && record.sha256 || '').toLowerCase();
      const version = String(record && record.version || '');
      const publisher = String(record && record.publisher || '');
      if (!perm || !/^[a-f0-9]{64}$/.test(digest) || !version) return false;
      const key = JSON.stringify([pl.id, digest, version, publisher, perm, clip(req && (req.command || req.path || ''), 100)]);
      if (this.grants.has(key)) return this.grants.get(key);
      if (typeof this.askPermission !== 'function') return false;
      const a = await this.askPermission({
        pluginId: pl.id, permission: perm, packageSha256: digest,
        version, publisher, details: req
      });
      const allowed = a === true || a === 'always';
      if (a === 'always' || a === 'never') this.grants.set(key, allowed);
      return allowed;
    }
    _kill(pl, state, reason) {
      if (pl.state === 'stopped' || pl.state === 'crashed') return; const wasRunning = pl.state === 'running';
      pl.state = state; this.clearTimer(pl.readyTimer);
      for (const [, p] of pl.pending) { this.clearTimer(p.t); p.no(new HostError(`El plugin terminó: ${reason}`, 'PLUGIN_ENDED')); } pl.pending.clear();
      try { pl.jail && pl.jail.terminate(); } catch (_) {}
      for (const panelId of pl.panels) { try { if (typeof this.ui.closePanel === 'function') this.ui.closePanel({ pluginId: pl.id, panelId }); } catch (_) {} } pl.panels.clear();
      if (state === 'crashed') { pl.restarts++; if (typeof this.ui.onCrash === 'function') { try { this.ui.onCrash({ pluginId: pl.id, reason, wasRunning, canRestart: pl.restarts <= this.lim.maxRestarts }); } catch (_) {} } }
    }
    async dispose() { this.stopWatchdog(); for (const pl of [...this.plugins.values()]) { try { await this.stop(pl.id); } catch (_) {} } }
  }

  // ───────────────────────── Paneles en el navegador ─────────────────────────
  // ui listo para usar con un contenedor del DOM: crea un iframe aislado por panel y reenvía sus mensajes al plugin.
  function createBrowserUi({ document: doc, window: win, container, getHost, onMessage, onLog }) {
    doc = doc || document; win = win || window; const panels = new Map();
    const key = (a, b) => `${a}\u0000${b}`;
    const listener = (e) => {
      if (!e.data || !e.data.__wv) return;
      for (const [k, p] of panels) if (e.source === p.iframe.contentWindow) { const host = getHost(); if (host) host.panelEvent(p.pluginId, p.panelId, 'message', e.data.m).catch(() => {}); return; }
    };
    win.addEventListener('message', listener);
    return {
      createPanel({ pluginId, panelId, title, options }) {
        const iframe = doc.createElement('iframe'); iframe.setAttribute('sandbox', options && options.enableScripts ? 'allow-scripts' : ''); iframe.title = title || 'Panel'; iframe.style.cssText = 'width:100%;height:100%;border:0;background:transparent';
        container.appendChild(iframe); panels.set(key(pluginId, panelId), { iframe, pluginId, panelId, title });
      },
      setPanelHtml({ pluginId, panelId, html }) { const p = panels.get(key(pluginId, panelId)); if (p) p.iframe.srcdoc = buildPanelDoc(html); },
      postToPanel({ pluginId, panelId, message }) { const p = panels.get(key(pluginId, panelId)); if (p && p.iframe.contentWindow) p.iframe.contentWindow.postMessage(message, '*'); },
      revealPanel({ pluginId, panelId }) { const p = panels.get(key(pluginId, panelId)); if (p) p.iframe.style.display = 'block'; },
      closePanel({ pluginId, panelId }) { const p = panels.get(key(pluginId, panelId)); if (p) { p.iframe.remove(); panels.delete(key(pluginId, panelId)); } },
      log: (e) => { if (onLog) onLog(e); },
      hostCall: async ({ pluginId, name, payload }) => { if (name === 'ui.showMessage' && onMessage) return onMessage({ pluginId, ...payload }); throw Object.assign(new Error(`No disponible: ${name}`), { code: 'CAPABILITY_UNAVAILABLE' }); },
      dispose() { win.removeEventListener('message', listener); for (const p of panels.values()) p.iframe.remove(); panels.clear(); }
    };
  }

  return { HostError, crc32, unzip, readPackage, inlineResources, buildPanelDoc, createMemoryStore, createIndexedDbStore, createBrowserJail, createWebHost, createBrowserUi, PANEL_CSP, DEFAULTS };
});

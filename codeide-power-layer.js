'use strict';
/*
 * CodeIDE Power Layer (capa 2) — Node.js
 * ---------------------------------------------------------------------------
 * Da a las extensiones, de forma CONTROLADA, lo que el sandbox de la capa 1 les niega:
 *   · fs acotado: solo su carpeta (lectura) y su carpeta de datos (lectura/escritura), con control de enlaces simbólicos
 *   · child_process con permisos: lista de comandos, tope de procesos, tiempo y salida, sin shell, entorno limpio.
 *     Los procesos NO se ejecutan aquí: pasan por un adaptador (tu Linux/PRoot real, o Node directo).
 *   · StdioJsonRpc: protocolo de los servidores de lenguaje (LSP) y depuradores (DAP) sobre stdin/stdout
 *   · PermissionBroker: pregunta al usuario, recuerda "siempre/nunca" y lo guarda
 *   · negotiateEngine / classifyExtension: decide si un plugin es compatible antes de ejecutarlo
 *
 * Uso con la capa 1:
 *   const power = createPowerLayer({ adapter: createNodeProcessAdapter({ wrap }), policy, askUser });
 *   const runtime = new ExtensionRuntime({ storagePath, host: { ...miHost, modules: power.modules, permissions: power.permissions } });
 *
 * AVISO: nada de esto es un aislamiento por sí mismo. La barrera real contra un plugin malicioso es el adaptador:
 * ejecuta los procesos dentro de un entorno con montajes mínimos (PRoot/contenedor), nunca con tu usuario completo.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { EventEmitter } = require('events');

const API_TARGET = '1.90.0';
const safeName = (v) => String(v || '').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 120) || 'extension';
const within = (root, p) => { const r = path.resolve(root), a = path.resolve(p); return a === r || a.startsWith(r + path.sep); };
const fail = (code, msg) => Object.assign(new Error(msg), { code });
const enoent = (p) => fail('ENOENT', `ENOENT: no such file or directory, '${String(p).slice(0, 200)}'`);

// ───────────────────────── Permisos ─────────────────────────
function createPermissionBroker({ ask, remember = true, store } = {}) {
  // Legacy grants are deliberately not reused: their keys did not include
  // the package digest and could survive an extension update.
  const loaded = store && store.load ? Object.entries(store.load() || {}) : [];
  const memory = new Map(loaded.filter(([key, value]) => {
    try {
      const parts = JSON.parse(key);
      return Array.isArray(parts) && parts.length === 6 &&
        typeof parts[0] === 'string' && !!parts[0] &&
        typeof parts[1] === 'string' && /^[a-f0-9]{64}$/.test(parts[1]) &&
        typeof parts[2] === 'string' && !!parts[2] &&
        typeof parts[3] === 'string' &&
        typeof parts[4] === 'string' && !!parts[4] &&
        typeof parts[5] === 'string' && typeof value === 'boolean';
    } catch (_) { return false; }
  }));
  const identityOf = (r) => {
    if (!r || typeof r.extensionId !== 'string' || !r.extensionId.trim()) return null;
    const digest = String(r.packageSha256 || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(digest)) return null;
    if (typeof r.version !== 'string' || !r.version.trim()) return null;
    return {
      extensionId: r.extensionId,
      packageSha256: digest,
      version: r.version,
      publisher: typeof r.publisher === 'string' ? r.publisher : ''
    };
  };
  const keyOf = (r) => {
    const identity = identityOf(r);
    if (!identity || typeof r.permission !== 'string' || !r.permission.trim()) return null;
    return JSON.stringify([identity.extensionId, identity.packageSha256, identity.version, identity.publisher, r.permission, String(r.command || '')]);
  };
  const persist = () => { if (store && store.save) store.save(Object.fromEntries(memory)); };
  return {
    async request(req) {
      const k = keyOf(req);
      if (!k) return false; // identidad incompleta = denegación por defecto
      if (memory.has(k)) return memory.get(k);
      if (typeof ask !== 'function') return false;
      const answer = await ask({ ...req, ...identityOf(req) }); // true | false | 'always' | 'never'
      if (answer === 'always' || answer === 'never') {
        if (remember) { memory.set(k, answer === 'always'); persist(); }
        return answer === 'always';
      }
      return answer === true;
    },
    forget(extensionId, packageSha256) {
      const digest = packageSha256 && String(packageSha256).toLowerCase();
      for (const k of [...memory.keys()]) {
        let parts;
        try { parts = JSON.parse(k); } catch (_) { parts = null; }
        if (!extensionId || (Array.isArray(parts) && parts[0] === extensionId && (!digest || parts[1] === digest))) memory.delete(k);
      }
      persist();
    },
    snapshot: () => Object.fromEntries(memory)
  };
}

// ───────────────────────── fs acotado ─────────────────────────
function createFsModule({ readRoots, writeRoots }) {
  const realOf = (p) => { // realpath del ancestro existente + el resto: evita escapar con enlaces simbólicos
    let cur = path.resolve(p); const rest = [];
    while (!fs.existsSync(cur)) { const up = path.dirname(cur); if (up === cur) break; rest.unshift(path.basename(cur)); cur = up; }
    try { return path.join(fs.realpathSync(cur), ...rest); } catch (_) { return null; }
  };
  const roots = (list) => list.map((r) => { try { return fs.realpathSync(r); } catch (_) { return path.resolve(r); } });
  const R = roots(readRoots), W = roots(writeRoots);
  const guard = (p, write) => { const real = realOf(String(p)); const ok = real && (write ? W : R.concat(W)).some((root) => within(root, real)); if (!ok) throw enoent(p); return real; };
  const stat = (s) => ({ size: s.size, mtimeMs: s.mtimeMs, mtime: new Date(s.mtimeMs), isFile: () => s.isFile(), isDirectory: () => s.isDirectory(), isSymbolicLink: () => false });
  const MAX = 20 * 1024 * 1024;
  const sync = {
    readFileSync: (p, o) => { const a = guard(p); if (fs.statSync(a).size > MAX) throw fail('EFBIG', 'file too large'); return fs.readFileSync(a, o); },
    existsSync: (p) => { try { return fs.existsSync(guard(p)); } catch (_) { return false; } },
    readdirSync: (p, o) => { const a = guard(p); return o && o.withFileTypes ? fs.readdirSync(a, { withFileTypes: true }).map((e) => ({ name: e.name, isFile: () => e.isFile(), isDirectory: () => e.isDirectory(), isSymbolicLink: () => false })) : fs.readdirSync(a); },
    statSync: (p) => stat(fs.statSync(guard(p))), lstatSync: (p) => stat(fs.statSync(guard(p))),
    accessSync: (p) => { fs.accessSync(guard(p)); },
    writeFileSync: (p, d, o) => { const a = guard(p, true); if (Buffer.byteLength(d) > MAX) throw fail('EFBIG', 'data too large'); fs.writeFileSync(a, d, o); },
    appendFileSync: (p, d, o) => fs.appendFileSync(guard(p, true), d, o),
    mkdirSync: (p, o) => fs.mkdirSync(guard(p, true), o),
    rmSync: (p, o) => fs.rmSync(guard(p, true), o), unlinkSync: (p) => fs.unlinkSync(guard(p, true)),
    renameSync: (a, b) => fs.renameSync(guard(a, true), guard(b, true)), copyFileSync: (a, b) => fs.copyFileSync(guard(a), guard(b, true))
  };
  const out = { ...sync }, promises = {};
  for (const [name, fn] of Object.entries(sync)) {
    if (!name.endsWith('Sync')) continue; const base = name.slice(0, -4);
    if (base === 'exists') continue;
    promises[base] = (...a) => new Promise((ok, no) => { try { ok(fn(...a)); } catch (e) { no(e); } });
    out[base] = (...a) => { const cb = typeof a[a.length - 1] === 'function' ? a.pop() : null; let r, e = null; try { r = fn(...a); } catch (x) { e = x; } if (cb) queueMicrotask(() => cb(e, r)); };
  }
  out.promises = promises; out.constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 };
  return Object.freeze(out);
}

// ───────────────────────── child_process con permisos ─────────────────────────
function createNodeProcessAdapter({ wrap, extraEnv } = {}) {
  return {
    async spawn({ command, args, cwd, env }) {
      let c = command, a = args; if (wrap) { const w = wrap({ command, args, cwd }); c = w.command; a = w.args; }
      const child = cp.spawn(c, a, { cwd, env: { ...env, ...(extraEnv || {}) }, shell: false, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      return {
        pid: child.pid, write: (d) => child.stdin.write(d), end: () => child.stdin.end(),
        onStdout: (f) => child.stdout.on('data', f), onStderr: (f) => child.stderr.on('data', f),
        onExit: (f) => child.on('close', (code, signal) => f(code, signal)), onError: (f) => child.on('error', f),
        kill: (s) => child.kill(s || 'SIGTERM')
      };
    }
  };
}

function createChildProcessModule({ adapter, policy, extensionId, cwdRoots, defaultCwd, runtime }) {
  let live = 0;
  const allowed = (command) => policy.allow === '*' || (policy.allow || []).includes(path.basename(String(command)));
  function spawn(command, args, options) {
    if (!Array.isArray(args)) { options = args; args = []; }
    options = options || {}; command = String(command); args = args.map(String);
    if (options.shell) throw fail('EACCES', 'shell execution is not allowed; pass command and arguments separately');
    if (args.length > 200 || args.some((x) => x.length > 8192)) throw fail('E2BIG', 'too many or too long arguments');
    if (!allowed(command)) throw fail('EACCES', `command '${path.basename(command)}' is not in the policy allow-list`);
    if (live >= (policy.maxProcesses || 4)) throw fail('EAGAIN', 'too many running processes for this extension');
    const cwd = options.cwd ? path.resolve(String(options.cwd)) : defaultCwd;
    if (!cwdRoots.some((r) => within(r, cwd))) throw fail('EACCES', 'cwd is outside the allowed folders');
    const env = { PATH: policy.path || '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8' };
    for (const k of Object.keys(options.env || {})) if ((policy.envAllow || []).includes(k)) env[k] = String(options.env[k]);

    const child = new EventEmitter(); const stdout = new EventEmitter(), stderr = new EventEmitter();
    for (const s of [stdout, stderr]) { s.setEncoding = (e) => { s._enc = e; return s; }; s.pause = s.resume = () => s; }
    const queue = []; let handle = null, ended = false, total = 0, timer = null;
    child.stdout = stdout; child.stderr = stderr; child.killed = false; child.exitCode = null; child.pid = undefined;
    child.stdin = { write: (d) => { if (handle) handle.write(d); else queue.push(d); return true; }, end: () => { if (handle) handle.end(); else queue.push(null); }, on() { return child.stdin; } };
    child.kill = (sig) => { child.killed = true; if (handle) handle.kill(sig); else ended = true; return true; };
    const done = (code, signal) => { if (ended && child.exitCode !== null) return; ended = true; clearTimeout(timer); live--; child.exitCode = code; child.emit('exit', code, signal); child.emit('close', code, signal); };
    const data = (stream) => (chunk) => { total += chunk.length; if (total > (policy.maxOutputBytes || 1048576)) { child.emit('error', fail('EFBIG', 'process output limit exceeded')); child.kill('SIGKILL'); return; } stream.emit('data', stream._enc ? Buffer.from(chunk).toString(stream._enc) : Buffer.from(chunk)); };
    live++;
    (async () => {
      try {
        if (runtime && typeof runtime._permission === 'function') await runtime._permission('process.spawn', { extensionId, command: path.basename(command), args });
        if (child.killed) { done(null, 'SIGKILL'); return; }
        handle = await adapter.spawn({ command, args, cwd, env }); child.pid = handle.pid;
        handle.onStdout(data(stdout)); handle.onStderr(data(stderr));
        handle.onError((e) => child.emit('error', e)); handle.onExit((code, sig) => done(code, sig));
        for (const d of queue.splice(0)) { if (d === null) handle.end(); else handle.write(d); }
        timer = setTimeout(() => { child.emit('error', fail('ETIMEDOUT', 'process time limit exceeded')); child.kill('SIGKILL'); }, options.timeout > 0 ? Math.min(options.timeout, policy.maxTimeoutMs || 600000) : (policy.timeoutMs || 120000));
      } catch (e) { live--; ended = true; queueMicrotask(() => { child.emit('error', e); child.emit('close', null, null); }); }
    })();
    return child;
  }
  function execFile(file, args, options, cb) {
    if (typeof args === 'function') { cb = args; args = []; options = {}; } else if (typeof options === 'function') { cb = options; options = {}; }
    let c; try { c = spawn(file, args, options); } catch (e) { if (cb) queueMicrotask(() => cb(e, '', '')); return null; }
    let so = '', se = ''; c.stdout.on('data', (d) => { so += d; }); c.stderr.on('data', (d) => { se += d; });
    let failure = null; c.on('error', (e) => { failure = e; });
    c.on('close', (code) => { if (cb) cb(failure || (code ? Object.assign(new Error(`Command failed: ${file}`), { code }) : null), so, se); });
    return c;
  }
  const nope = (name) => () => { throw fail('ENOSYS', `${name} is not supported: processes run asynchronously through the host`); };
  return Object.freeze({ spawn, execFile, exec: nope('exec (needs a shell)'), execSync: nope('execSync'), spawnSync: nope('spawnSync'), execFileSync: nope('execFileSync'), fork: nope('fork') });
}

// ───────────────────────── JSON-RPC por stdio (LSP/DAP) ─────────────────────────
class StdioJsonRpc extends EventEmitter {
  constructor(proc, { requestTimeout = 30000, maxMessage = 8 * 1024 * 1024 } = {}) {
    super(); this.proc = proc; this.buf = Buffer.alloc(0); this.nextId = 1; this.pending = new Map(); this.requestTimeout = requestTimeout; this.maxMessage = maxMessage;
    this.reqHandlers = new Map(); this.noteHandlers = new Map(); this.disposed = false;
    proc.stdout.on('data', (c) => this._data(c));
    proc.on('close', () => this.dispose(new Error('process closed')));
    proc.on('error', (e) => this.dispose(e));
  }
  _data(chunk) {
    this.buf = Buffer.concat([this.buf, Buffer.from(chunk)]);
    for (;;) {
      const he = this.buf.indexOf('\r\n\r\n'); if (he < 0) return;
      const m = /Content-Length:\s*(\d+)/i.exec(this.buf.subarray(0, he).toString('ascii'));
      if (!m) { this.buf = this.buf.subarray(he + 4); continue; }
      const len = Number(m[1]);
      if (len > this.maxMessage) { this.buf = Buffer.alloc(0); this.emit('protocolError', new Error('message too large')); return; }
      if (this.buf.length < he + 4 + len) return;
      const body = this.buf.subarray(he + 4, he + 4 + len).toString('utf8'); this.buf = this.buf.subarray(he + 4 + len);
      let msg; try { msg = JSON.parse(body); } catch (_) { this.emit('protocolError', new Error('invalid JSON')); continue; }
      this._message(msg);
    }
  }
  _message(m) {
    if (m.id !== undefined && m.method === undefined && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); clearTimeout(p.timer); if (m.error) p.reject(Object.assign(new Error(m.error.message || 'RPC error'), { code: m.error.code, data: m.error.data })); else p.resolve(m.result); return; }
    if (m.method !== undefined && m.id !== undefined) { // petición del servidor hacia nosotros
      const h = this.reqHandlers.get(m.method);
      Promise.resolve().then(() => (h ? h(m.params) : Promise.reject(Object.assign(new Error('Method not found'), { code: -32601 }))))
        .then((result) => this._send({ jsonrpc: '2.0', id: m.id, result: result === undefined ? null : result }), (e) => this._send({ jsonrpc: '2.0', id: m.id, error: { code: e.code || -32603, message: String(e.message) } }));
      return;
    }
    if (m.method !== undefined) { const h = this.noteHandlers.get(m.method); if (h) { try { h(m.params); } catch (_) {} } this.emit('notification', m.method, m.params); }
  }
  _send(obj) { if (this.disposed) return; const body = Buffer.from(JSON.stringify(obj), 'utf8'); this.proc.stdin.write(`Content-Length: ${body.length}\r\n\r\n`); this.proc.stdin.write(body); }
  request(method, params, timeout = this.requestTimeout) {
    if (this.disposed) return Promise.reject(new Error('connection disposed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => { const timer = setTimeout(() => { this.pending.delete(id); reject(fail('ETIMEDOUT', `request '${method}' timed out`)); }, timeout); this.pending.set(id, { resolve, reject, timer }); this._send({ jsonrpc: '2.0', id, method, params }); });
  }
  notify(method, params) { this._send({ jsonrpc: '2.0', method, params }); }
  onRequest(method, fn) { this.reqHandlers.set(method, fn); }
  onNotification(method, fn) { this.noteHandlers.set(method, fn); }
  dispose(reason) { if (this.disposed) return; this.disposed = true; for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(reason || new Error('disposed')); } this.pending.clear(); try { this.proc.kill(); } catch (_) {} this.emit('close'); }
}

// ───────────────────────── Compatibilidad de versión ─────────────────────────
function parseVersion(v) { const m = /(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?/.exec(String(v)); if (!m) return null; const n = (x) => (x === undefined || isNaN(Number(x)) ? 0 : Number(x)); return [Number(m[1]), n(m[2]), n(m[3])]; }
const cmpV = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; };
function negotiateEngine(manifest, target = API_TARGET) {
  const req = manifest && manifest.engines && manifest.engines.vscode;
  if (!req || String(req).trim() === '*') return { compatible: true, required: '*', target };
  const text = String(req).trim(), min = parseVersion(text), t = parseVersion(target);
  if (!min || !t) return { compatible: false, required: text, target, reason: 'unreadable engines.vscode range' };
  if (cmpV(t, min) < 0) return { compatible: false, required: text, target, reason: `extension needs VS Code API ${min.join('.')} or newer; CodeIDE emulates ${target}` };
  const op = (/^(\^|~|>=|>|=)/.exec(text) || [])[1] || '^';
  if (op === '^' && min[0] > 0 && t[0] > min[0]) return { compatible: true, required: text, target, warning: 'extension declares an older major API version' };
  if (op === '~' && (t[0] !== min[0] || t[1] !== min[1])) return { compatible: true, required: text, target, warning: 'extension pins a different minor API version' };
  return { compatible: true, required: text, target };
}
function classifyExtension(manifest, availableHosts = {}) {
  const m = manifest && typeof manifest === 'object' ? manifest : {};
  const hosts = { node: true, web: true, ...(availableHosts || {}) };
  const hasMain = typeof m.main === 'string' && m.main.length > 0;
  const hasBrowser = typeof m.browser === 'string' && m.browser.length > 0;
  let kind = 'unavailable';
  let reason = '';

  // VS Code can ship both entry points. Prefer Node when that host exists;
  // fall back to the browser entry when Node is unavailable.
  if (hasMain && hosts.node) { kind = 'node'; reason = hasBrowser ? 'both entry points exist; Node host preferred' : 'main entry point'; }
  else if (hasBrowser && hosts.web) { kind = 'web'; reason = hasMain ? 'Node host unavailable; using browser fallback' : 'browser entry point'; }
  else if (!hasMain && !hasBrowser) { kind = 'declarative'; reason = 'no executable entry point'; }
  else if (hasMain && !hosts.node && !hasBrowser) { reason = 'requires Node extension host'; }
  else if (hasBrowser && !hosts.web && !hasMain) { reason = 'requires browser extension host'; }
  else { reason = 'no available host can run this extension'; }

  const extensionKind = Array.isArray(m.extensionKind) ? m.extensionKind.slice() : (m.extensionKind ? [m.extensionKind] : []);
  return {
    kind, reason, hasMain, hasBrowser,
    availableHosts: { node: !!hosts.node, web: !!hosts.web },
    extensionKind,
    activationEvents: Array.isArray(m.activationEvents) ? m.activationEvents.slice() : [],
    contributes: Object.keys(m.contributes && typeof m.contributes === 'object' ? m.contributes : {}),
    extensionDependencies: Array.isArray(m.extensionDependencies) ? m.extensionDependencies.slice() : [],
    extensionPack: Array.isArray(m.extensionPack) ? m.extensionPack.slice() : [],
    needsProcesses: false // capability is confirmed at runtime, never inferred from manifest names
  };
}

// ───────────────────────── Ensamblado ─────────────────────────
function createPowerLayer({ adapter, policy = {}, askUser, store } = {}) {
  const pol = { allow: [], maxProcesses: 4, timeoutMs: 120000, maxOutputBytes: 1048576, envAllow: [], ...policy };
  const permissions = createPermissionBroker({ ask: askUser, store });
  const factories = {
    fs: ({ extensionId, extensionPath, runtime }) => {
      const storageRoot = path.resolve((runtime && runtime.options && runtime.options.storagePath) || './.codeide-mobile', safeName(extensionId));
      fs.mkdirSync(storageRoot, { recursive: true });
      return createFsModule({ readRoots: [extensionPath], writeRoots: [storageRoot] });
    },
    child_process: ({ extensionId, extensionPath, runtime }) => {
      if (!adapter) throw fail('ENOSYS', 'no process adapter configured');
      const storageRoot = path.resolve((runtime && runtime.options && runtime.options.storagePath) || './.codeide-mobile', safeName(extensionId));
      fs.mkdirSync(storageRoot, { recursive: true });
      return createChildProcessModule({ adapter, policy: pol, extensionId, runtime, cwdRoots: [extensionPath, storageRoot, ...(pol.workspaceRoots || [])], defaultCwd: storageRoot });
    }
  };
  factories['fs/promises'] = (ctx) => factories.fs(ctx).promises;
  return { modules: factories, permissions, policy: pol };
}

module.exports = { createPowerLayer, createPermissionBroker, createFsModule, createChildProcessModule, createNodeProcessAdapter, StdioJsonRpc, negotiateEngine, classifyExtension, API_TARGET };

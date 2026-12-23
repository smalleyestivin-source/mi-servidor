#!/usr/bin/env node
'use strict';
/*
 * CodeIDE Linux Host v0.1.0 — ejecuta extensiones de CONFIANZA con Node real (Alpine/PRoot en el teléfono, o cualquier Linux)
 * ---------------------------------------------------------------------------
 * Es el "modo completo": la extensión corre con `require` real, `child_process`, `fs`, `net`… dentro de ESTE proceso.
 * Habla el mismo protocolo que codeide-web-worker.js, así que la página/aplicación lo usa igual que a la jaula:
 *
 *   aplicación → host:  { t:'call', id, method, args }  |  { t:'hostreply', id, ok, value, error }
 *   host → aplicación:  { t:'ready', node, pid } | { t:'res', id, ok, value|error } | { t:'hostcall', id, name, payload } | { t:'log', level, message }
 *   métodos: install · activate · deactivate · command · webviewEvent · fire · authChanged · list · ping · shutdown
 *
 * SEGURIDAD (léelo antes de usarlo):
 *  - Esto NO es una jaula. La extensión tiene los permisos de este proceso. Por eso el host se niega a instalar nada que no esté
 *    en la lista de confianza (`--trust publisher.nombre` o `--trust publisher.nombre=<sha256 del .vsix>`). Sin lista, rechaza todo.
 *  - Con el hash, solo se acepta ese .vsix exacto, instalado por `install({vsix})`.
 *  - Lánzalo UN proceso por extensión, con variables de entorno mínimas y límite de memoria: usa `spawnSpec()`.
 *  - workspace.fs (la API de VS Code) solo toca las carpetas permitidas (`--root`, más la carpeta de almacenamiento). Ojo: el
 *    `require('fs')` real de la extensión NO está limitado por eso; el aislamiento real lo da quién lanza el proceso.
 *  - Los permisos de la API (`permissions.request`) se preguntan a la aplicación; sin respuesta en el plazo, se deniegan.
 *
 * Uso:  node codeide-linux-host.js --storage DIR --ext-dir DIR [--root DIR]… [--trust ID[=SHA256]]… [--stdio]
 *       Con IPC (fork) usa process.send; con --stdio o sin IPC, líneas JSON por stdin/stdout.
 * Requiere Node 22.12 o superior si la extensión viene empaquetada como ESM (require(esm)).
 */
const fs = require('fs'); const fsp = fs.promises; const path = require('path'); const crypto = require('crypto');
const A = require('./codeide-mobile-api.js'); const H = require('./codeide-web-host.js');
const VERSION = '0.1.0';

const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const plain = (v) => { try { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } catch (_) { return undefined; } };
const errOf = (e) => ({ message: clip((e && e.message) || e, 500), code: clip(e && e.code, 60), name: clip(e && e.name, 60) });
const mkErr = (message, code) => Object.assign(new Error(message), { code });
const sha256hex = (u8) => crypto.createHash('sha256').update(u8).digest('hex');

function parseTrust(list) {
  const m = new Map();
  for (const raw of [].concat(list || [])) { const s = String(raw).trim(); if (!s) continue; const i = s.indexOf('='); const id = (i < 0 ? s : s.slice(0, i)).toLowerCase(); const h = i < 0 ? null : s.slice(i + 1).toLowerCase(); if (h !== null && !/^[0-9a-f]{64}$/.test(h)) throw mkErr(`Hash inválido para ${id}: debe ser SHA-256 en hexadecimal (64 caracteres)`, 'BAD_TRUST'); m.set(id, h); }
  return m;
}

/** Orden de lanzamiento recomendado: un proceso por extensión, entorno mínimo, límite de memoria. */
function spawnSpec({ storage, extDir, roots = [], trust = [], memMB = 256, nodePath = process.execPath, execArgv = [] }) {
  const args = [`--max-old-space-size=${Math.max(64, memMB | 0)}`, ...execArgv, __filename, '--storage', storage, '--ext-dir', extDir];
  for (const r of roots) args.push('--root', r); for (const t of trust) args.push('--trust', t);
  const env = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: storage, LANG: process.env.LANG || 'C.UTF-8', TMPDIR: path.join(storage, 'tmp') };
  return { command: nodePath, args, env, options: { stdio: ['pipe', 'pipe', 'pipe', 'ipc'], env, cwd: storage } };
}

function createLinuxHost(opts = {}) {
  const send = typeof opts.send === 'function' ? opts.send : () => {};
  const storage = path.resolve(opts.storage || './.codeide-linux'); const extDir = path.resolve(opts.extDir || path.join(storage, 'extensions'));
  fs.mkdirSync(storage, { recursive: true }); fs.mkdirSync(extDir, { recursive: true }); fs.mkdirSync(path.join(storage, 'tmp'), { recursive: true });
  const realRoots = [storage, ...(opts.roots || [])].map((p) => { fs.mkdirSync(path.resolve(p), { recursive: true }); return fs.realpathSync(path.resolve(p)); });
  const trusted = parseTrust(opts.trust); const callTimeout = opts.hostCallTimeoutMs || 30000; const permTimeout = opts.permissionTimeoutMs || 30000;

  // ── llamadas hacia la aplicación ──
  let seq = 0; const pending = new Map();
  const call = (name, payload, timeoutMs = callTimeout) => new Promise((ok, no) => {
    const id = ++seq; const t = setTimeout(() => { if (pending.delete(id)) no(mkErr(`host call timed out: ${name}`, 'HOST_TIMEOUT')); }, timeoutMs); if (t.unref) t.unref();
    pending.set(id, { ok, no, t }); send({ t: 'hostcall', id, name: clip(name, 80), payload: plain(payload) });
  });

  // ── workspace.fs real, limitado a las carpetas permitidas ──
  const eperm = (p) => mkErr(`NoPermissions: ${clip(p, 200)} está fuera de las carpetas permitidas`, 'NoPermissions');
  const toPath = (u) => {
    if (typeof u === 'string') return u.startsWith('file://') ? decodeURIComponent(new URL(u).pathname) : u;
    if (u && typeof u === 'object') { if (u.scheme && u.scheme !== 'file') throw mkErr(`Esquema no soportado: ${u.scheme}`, 'Unavailable'); const p = u.fsPath || u.path; if (typeof p === 'string') return p; }
    throw mkErr('Ruta no válida', 'FileNotFound');
  };
  async function guard(p) {
    const abs = path.resolve(toPath(p)); let cur = abs;
    for (;;) {
      try { const real = await fsp.realpath(cur); const full = path.join(real, path.relative(cur, abs)); if (!realRoots.some((r) => full === r || full.startsWith(r + path.sep))) throw eperm(abs); return abs; }
      catch (e) { if (e && e.code === 'ENOENT') { const up = path.dirname(cur); if (up === cur) throw e; cur = up; continue; } throw e; }
    }
  }
  const fsErr = (e) => { if (e && e.code === 'ENOENT') e.code = 'FileNotFound'; else if (e && e.code === 'EEXIST') e.code = 'FileExists'; else if (e && (e.code === 'EACCES' || e.code === 'EPERM')) e.code = 'NoPermissions'; else if (e && e.code === 'EISDIR') e.code = 'FileIsADirectory'; else if (e && e.code === 'ENOTDIR') e.code = 'FileNotADirectory'; return e; };
  const typeOf = (st) => (st.isDirectory() ? 2 : st.isFile() ? 1 : 0);
  const wrap = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { throw fsErr(e); } };
  const fsAdapter = {
    stat: wrap(async (u) => { const p = await guard(u); const l = await fsp.lstat(p); const st = l.isSymbolicLink() ? await fsp.stat(p) : l; return { type: typeOf(st) | (l.isSymbolicLink() ? 64 : 0), ctime: Math.round(st.ctimeMs), mtime: Math.round(st.mtimeMs), size: st.size }; }),
    readDirectory: wrap(async (u) => { const p = await guard(u); const out = []; for (const d of await fsp.readdir(p, { withFileTypes: true })) { let type = d.isDirectory() ? 2 : d.isFile() ? 1 : 0; if (d.isSymbolicLink()) { try { type = typeOf(await fsp.stat(path.join(p, d.name))) | 64; } catch (_) { type = 64; } } out.push([d.name, type]); } return out; }),
    createDirectory: wrap(async (u) => { await fsp.mkdir(await guard(u), { recursive: true }); }),
    readFile: wrap(async (u) => new Uint8Array(await fsp.readFile(await guard(u)))),
    writeFile: wrap(async (u, content) => { const p = await guard(u); await fsp.mkdir(path.dirname(p), { recursive: true }); await fsp.writeFile(p, content instanceof Uint8Array ? content : Buffer.from(content || [])); }),
    delete: wrap(async (u, o = {}) => { await fsp.rm(await guard(u), { recursive: !!(o && o.recursive), force: false }); }),
    rename: wrap(async (a, b, o = {}) => { const s = await guard(a), d = await guard(b); if (!(o && o.overwrite)) { try { await fsp.lstat(d); throw mkErr('FileExists', 'EEXIST'); } catch (e) { if (e.code !== 'ENOENT') throw e; } } await fsp.rename(s, d); }),
    copy: wrap(async (a, b, o = {}) => { const s = await guard(a), d = await guard(b); await fsp.cp(s, d, { recursive: true, force: !!(o && o.overwrite), errorOnExist: !(o && o.overwrite) }); }),
    isWritableFileSystem: (scheme) => scheme === 'file',
  };

  const host = {
    ui: { log: (e) => send({ t: 'log', level: clip(e && e.level, 10) || 'info', message: clip(e && e.message, 2000) }), applyContributions: (p) => call('ui.applyContributions', p), removeContributions: (p) => call('ui.removeContributions', p) },
    permissions: { request: (req) => call('permissions.request', req, permTimeout) }, // sin respuesta a tiempo → se rechaza (la promesa falla)
    fs: fsAdapter,
    rpc: { request: (name, payload) => call(name, payload) },
  };
  let rt = null;
  const runtime = () => { if (!rt) { rt = mkRuntime(); globalThis.__CODEIDE_VSCODE_API__ = rt.api; } return rt; };
  const mkRuntime = () => (new A.ExtensionRuntime({ host, isolation: 'process', allowInProcess: true, availableHosts: { node: true }, storagePath: path.join(storage, 'state'), activationTimeout: opts.activationTimeout || 30000 }));

  // ── confianza e instalación ──
  const checkTrust = (id, vsixHash) => {
    const key = String(id).toLowerCase();
    if (!trusted.size || !trusted.has(key)) throw mkErr(`La extensión ${id} no está en la lista de confianza de este host (--trust). Este modo ejecuta código con los permisos del proceso y no instala nada que no hayas autorizado.`, 'NOT_TRUSTED');
    const want = trusted.get(key);
    if (want) { if (!vsixHash) throw mkErr(`La confianza de ${id} está fijada a un hash: instálala con install({vsix}).`, 'NOT_TRUSTED'); if (vsixHash !== want) throw mkErr(`El .vsix de ${id} no coincide con el hash autorizado (${vsixHash.slice(0, 12)}… ≠ ${want.slice(0, 12)}…)`, 'HASH_MISMATCH'); }
  };
  const idOf = (m) => `${m.publisher}.${m.name}`;
  // Las extensiones ESM hacen `import 'vscode'`, que el enganche de require() no ve. Se les deja un paquete `vscode` (solo si no traen uno)
  // que apunta a la API del runtime. Los nombres exportados se generan de la API real.
  async function ensureVscodeShim(dest) {
    const dir = path.join(dest, 'node_modules', 'vscode'); try { await fsp.access(path.join(dir, 'package.json')); return; } catch (_) {}
    const api = runtime().api; const names = Object.keys(api).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k) && k !== 'default');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'vscode', version: '0.0.0-codeide', main: 'index.cjs', exports: { '.': { import: './index.mjs', require: './index.cjs', default: './index.cjs' } } }));
    await fsp.writeFile(path.join(dir, 'index.cjs'), "module.exports = globalThis.__CODEIDE_VSCODE_API__;\n");
    await fsp.writeFile(path.join(dir, 'index.mjs'), `const v = globalThis.__CODEIDE_VSCODE_API__;\nexport default v;\n${names.map((n) => `export const ${n} = v.${n};`).join('\n')}\n`);
  }
  async function writePackage(files, id, version) {
    const dest = path.join(extDir, `${id}-${String(version).replace(/[^\w.+-]/g, '_')}`); await fsp.rm(dest, { recursive: true, force: true }); await fsp.mkdir(dest, { recursive: true });
    for (const [name, bytes] of Object.entries(files)) {
      const target = path.resolve(dest, name); if (target !== dest && !target.startsWith(dest + path.sep)) throw mkErr(`Ruta fuera del paquete: ${name}`, 'PATH_TRAVERSAL');
      await fsp.mkdir(path.dirname(target), { recursive: true }); await fsp.writeFile(target, bytes);
    }
    return dest;
  }
  const manifestOf = (files) => { const raw = files['package.json']; if (!raw) throw mkErr('package.json no encontrado', 'MANIFEST_NOT_FOUND'); try { return JSON.parse(new TextDecoder().decode(raw).replace(/^\uFEFF/, '')); } catch (e) { throw mkErr(`package.json inválido: ${e.message}`, 'INVALID_MANIFEST'); } };

  const methods = {
    async install({ vsix, dir, files, options, initialState }) {
      const r = runtime(); if (initialState && typeof initialState === 'object') r.options.initialState = Object.assign({}, r.options.initialState, initialState);
      let dest;
      if (vsix) {
        const bytes = new Uint8Array(await fsp.readFile(String(vsix))); const hash = sha256hex(bytes); const pkg = H.readPackage((await H.unzip(bytes, opts.unzipOptions || {})).files);
        checkTrust(idOf(pkg.manifest), hash); dest = await writePackage(pkg.files, idOf(pkg.manifest), pkg.manifest.version);
      } else if (dir) {
        const d = path.resolve(String(dir)); const m = JSON.parse(await fsp.readFile(path.join(d, 'package.json'), 'utf8')); checkTrust(idOf(m), null); dest = d;
      } else if (files && typeof files === 'object') {
        const bytes = {}; for (const [k, v] of Object.entries(files)) bytes[k] = typeof v === 'string' ? new TextEncoder().encode(v) : v && typeof v.b64 === 'string' ? new Uint8Array(Buffer.from(v.b64, 'base64')) : null; for (const k of Object.keys(bytes)) if (!bytes[k]) throw mkErr(`Contenido no válido para ${k} (usa texto o {b64})`, 'INVALID_FILES');
        const m = manifestOf(bytes); checkTrust(idOf(m), null); dest = await writePackage(bytes, idOf(m), m.version);
      } else throw mkErr('install necesita vsix, dir o files', 'INVALID_ARGS');
      await ensureVscodeShim(dest); const info = await r.installFromDirectory(dest, options || {}); const ext = r.extensions.get(info.id);
      return { info, mobileContributions: ext && ext.mobileContributions };
    },
    async activate({ id }) { await runtime().activate(String(id)); return { active: true }; },
    async deactivate({ id }) { await runtime().deactivate(String(id)); return true; },
    async command({ command, args }) { return runtime().api.commands.executeCommand(String(command), ...(Array.isArray(args) ? args : [])); },
    async webviewEvent({ panel, event, payload }) { return runtime().handleWebviewEvent(String(panel), String(event), payload); },
    async fire({ name, payload }) { runtime()._eventEmitter(String(name)).fire(payload); return true; },
    async authChanged({ provider }) { runtime().fireAuthSessionsChanged(String(provider)); return true; },
    async list() { const r = runtime(); return { extensions: [...r.extensions.keys()], commands: [...r.commandHandlers.keys()], providers: r.providers.size, node: process.versions.node, pid: process.pid }; },
    async ping() { return 'pong'; },
    async shutdown() { try { if (rt) for (const id of [...rt.extensions.keys()]) { try { await rt.deactivate(id); } catch (_) {} } } finally { setTimeout(() => (opts.onShutdown || (() => process.exit(0)))(), 20); } return true; },
  };

  async function handle(m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hostreply') { const p = pending.get(m.id); if (!p) return; pending.delete(m.id); clearTimeout(p.t); if (m.ok) p.ok(m.value); else p.no(mkErr(clip(m.error && m.error.message, 500) || 'host error', clip(m.error && m.error.code, 60))); return; }
    if (m.t !== 'call') return;
    const f = Object.prototype.hasOwnProperty.call(methods, m.method) ? methods[m.method] : null;
    try { if (!f) throw mkErr(`método desconocido: ${clip(m.method, 40)}`, 'UNKNOWN_METHOD'); send({ t: 'res', id: m.id, ok: true, value: plain(await f(m.args || {})) }); }
    catch (e) { send({ t: 'res', id: m.id, ok: false, error: errOf(e) }); }
  }
  return { handle, methods, host, get runtime() { return rt; }, fsAdapter, version: VERSION };
}

function main(argv) {
  const get = (k) => { const out = []; for (let i = 0; i < argv.length; i++) if (argv[i] === k && argv[i + 1] !== undefined) out.push(argv[++i]); return out; };
  const stdio = argv.includes('--stdio') || typeof process.send !== 'function';
  const rawOut = process.stdout.write.bind(process.stdout); const rawErr = process.stderr.write.bind(process.stderr);
  const send = stdio ? (m) => { try { rawOut(JSON.stringify(m) + '\n'); } catch (_) {} } : (m) => { try { process.send(m); } catch (_) {} };
  // lo que la extensión imprima NO debe mezclarse con el canal de mensajes: se reenvía como registro
  process.stdout.write = (c, e, cb) => { send({ t: 'log', level: 'info', message: clip(Buffer.isBuffer(c) ? c.toString('utf8') : c, 2000) }); if (typeof e === 'function') e(); else if (typeof cb === 'function') cb(); return true; };
  process.stderr.write = (c, e, cb) => { send({ t: 'log', level: 'error', message: clip(Buffer.isBuffer(c) ? c.toString('utf8') : c, 2000) }); if (typeof e === 'function') e(); else if (typeof cb === 'function') cb(); return true; };
  let host;
  try { host = createLinuxHost({ send, storage: get('--storage')[0], extDir: get('--ext-dir')[0], roots: get('--root'), trust: get('--trust') }); }
  catch (e) { rawErr(`No se pudo iniciar el host: ${e.message}\n`); process.exit(2); }
  process.on('unhandledRejection', (e) => send({ t: 'log', level: 'error', message: clip((e && e.message) || e, 500) }));
  process.on('uncaughtException', (e) => send({ t: 'log', level: 'error', message: clip((e && e.stack) || e, 800) }));
  if (stdio) { let buf = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; try { host.handle(JSON.parse(line)); } catch (e) { send({ t: 'log', level: 'error', message: 'JSON inválido: ' + clip(e.message, 100) }); } } }); process.stdin.on('end', () => host.methods.shutdown()); }
  else { process.on('message', (m) => host.handle(m)); process.on('disconnect', () => host.methods.shutdown()); }
  send({ t: 'ready', node: process.versions.node, pid: process.pid, version: VERSION });
}

module.exports = { createLinuxHost, spawnSpec, parseTrust, VERSION };
if (require.main === module) main(process.argv.slice(2));

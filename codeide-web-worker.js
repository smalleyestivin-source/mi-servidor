/*
 * CodeIDE Web Worker (pegamento) — corre DENTRO de un Web Worker, UNO POR PLUGIN
 * ---------------------------------------------------------------------------
 * Se concatena DESPUÉS de codeide-mobile-api.js (el núcleo ya expone CodeIDEMobileAPI) y lo conecta con la página mediante
 * mensajes. El plugin corre aquí; todo lo que necesita del exterior (pantalla, permisos, almacenamiento) pasa por
 * `host.rpc`, o sea por mensajes que la página decide si atender.
 *
 *   página → worker:  { t:'call', id, method, args }  |  { t:'hostreply', id, ok, value, error }
 *   worker → página:  { t:'ready' } | { t:'res', id, ok, value|error } | { t:'hostcall', id, name, payload } | { t:'log', level, message }
 *
 * Seguridad: antes de que cargue código del plugin se captura postMessage y se retira del alcance del plugin, para que
 * no pueda hablarle a la página fuera del camino previsto. Aun así la página trata TODO lo que sale de aquí como no confiable.
 */
(function () {
  'use strict';
  const nodeWorker = typeof self === 'undefined' || typeof self.postMessage !== 'function'; // worker_threads (solo pruebas)
  let rawPost, onMessage;
  if (nodeWorker) {
    const { parentPort } = require('worker_threads');
    rawPost = (m) => parentPort.postMessage(m); onMessage = (f) => parentPort.on('message', f);
  } else {
    rawPost = self.postMessage.bind(self);
    onMessage = (f) => self.addEventListener('message', (e) => f(e.data)); // addEventListener: el plugin no puede quitar nuestro oyente
    for (let o = self; o; o = Object.getPrototypeOf(o)) {
      if (Object.prototype.hasOwnProperty.call(o, 'postMessage')) { try { Object.defineProperty(o, 'postMessage', { value: undefined, configurable: true, writable: true }); } catch (_) {} }
    }
  }
  const A = typeof CodeIDEMobileAPI !== 'undefined' ? CodeIDEMobileAPI : globalThis.CodeIDEMobileAPI;
  if (!A || typeof A.ExtensionRuntime !== 'function') { rawPost({ t: 'log', level: 'error', message: 'CodeIDEMobileAPI no está cargado en el Worker' }); return; }

  const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
  const plain = (v) => { try { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); } catch (_) { return undefined; } }; // solo datos: nada de funciones ni referencias
  const errOf = (e) => ({ message: clip(e && e.message || e, 500), code: clip(e && e.code, 60), name: clip(e && e.name, 60) });

  let seq = 0; const pending = new Map();
  const call = (name, payload, timeoutMs = 30000) => new Promise((ok, no) => {
    const id = ++seq; const t = setTimeout(() => { if (pending.delete(id)) no(Object.assign(new Error(`host call timed out: ${name}`), { code: 'HOST_TIMEOUT' })); }, timeoutMs);
    pending.set(id, { ok, no, t }); rawPost({ t: 'hostcall', id, name: clip(name, 80), payload: plain(payload) });
  });
  const host = {
    ui: { log: (e) => rawPost({ t: 'log', level: clip(e && e.level, 10) || 'info', message: clip(e && e.message, 2000) }), applyContributions: (p) => call('ui.applyContributions', p), removeContributions: (p) => call('ui.removeContributions', p) },
    permissions: { request: (req) => call('permissions.request', req) },
    rpc: { request: (name, payload) => call(name, payload) }, // cualquier otra llamada del núcleo (ui.*, workspace.*, storage.*…) cae aquí
    modules: (typeof CodeIDENodeShims !== 'undefined' ? CodeIDENodeShims : (globalThis.CodeIDENodeShims || { create: () => ({}) })).create() // crypto, stream, zlib… (archivo codeide-node-shims.js)
  };
  const rt = new A.ExtensionRuntime({ host, isolation: 'vm', availableHosts: { node: true }, activationTimeout: 20000 });

  const methods = {
    async install({ files, options, initialState }) {
      if (initialState && typeof initialState === 'object') rt.options.initialState = Object.assign({}, rt.options.initialState, initialState);
      const info = await rt.installFromFiles(files, options || {}); const ext = rt.extensions.get(info.id);
      return { info, mobileContributions: ext && ext.mobileContributions };
    },
    async activate({ id }) { await rt.activate(String(id)); return { active: true }; },
    async deactivate({ id }) { await rt.deactivate(String(id)); return true; },
    async command({ command, args }) { return rt.api.commands.executeCommand(String(command), ...(Array.isArray(args) ? args : [])); },
    async webviewEvent({ panel, event, payload }) { return rt.handleWebviewEvent(String(panel), String(event), payload); },
    async fire({ name, payload }) { rt._eventEmitter(String(name)).fire(payload); return true; },
    async authChanged({ provider }) { rt.fireAuthSessionsChanged(String(provider)); return true; },
    async ping() { return 'pong'; }
  };
  onMessage(async (m) => {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hostreply') { const p = pending.get(m.id); if (!p) return; pending.delete(m.id); clearTimeout(p.t); if (m.ok) p.ok(m.value); else p.no(Object.assign(new Error(clip(m.error && m.error.message, 500) || 'host error'), { code: clip(m.error && m.error.code, 60) })); return; }
    if (m.t !== 'call') return;
    const f = Object.prototype.hasOwnProperty.call(methods, m.method) ? methods[m.method] : null;
    try { if (!f) throw Object.assign(new Error(`método desconocido: ${clip(m.method, 40)}`), { code: 'UNKNOWN_METHOD' }); rawPost({ t: 'res', id: m.id, ok: true, value: plain(await f(m.args || {})) }); }
    catch (e) { rawPost({ t: 'res', id: m.id, ok: false, error: errOf(e) }); }
  });
  if (!nodeWorker) {
    self.addEventListener('error', (e) => rawPost({ t: 'log', level: 'error', message: clip(e && e.message, 500) }));
    self.addEventListener('unhandledrejection', (e) => rawPost({ t: 'log', level: 'error', message: clip(e && e.reason && e.reason.message || e.reason, 500) }));
  } else { process.on('unhandledRejection', (e) => rawPost({ t: 'log', level: 'error', message: clip(e && e.message || e, 500) })); }
  rawPost({ t: 'ready' });
})();

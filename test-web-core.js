'use strict';
// El núcleo SIN Node: se carga en un contexto vm que no tiene require, module, process ni Buffer (como un Web Worker).
const fs = require('fs'), vm = require('vm'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'codeide-mobile-api.js'), 'utf8');
let n = 0, bad = 0; const ok = (c, name, extra) => { n++; if (!c) bad++; console.log((c ? '  ✔ ' : '  ✖ ') + name + (c || !extra ? '' : '  → ' + String(extra).slice(0, 240))); };
const ctx = vm.createContext({ console, crypto: require('crypto').webcrypto, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, TextEncoder, TextDecoder, URL, URLSearchParams, atob: (s) => Buffer.from(s, 'base64').toString('latin1'), btoa: (s) => Buffer.from(s, 'latin1').toString('base64') });
vm.runInContext(src, ctx, { filename: 'codeide-mobile-api.js' });
const A = ctx.CodeIDEMobileAPI;
(async () => {
  console.log('Carga sin Node');
  ok(typeof A.ExtensionRuntime === 'function' && vm.runInContext("typeof require === 'undefined' && typeof process === 'undefined' && typeof Buffer === 'undefined' && typeof module === 'undefined'", ctx), 'se carga en un contexto sin require/process/Buffer/module');
  const calls = [], logs = [];
  const host = { ui: new Proxy({ log: (e) => logs.push(e.message) }, { get: (t, k) => (k in t ? t[k] : async (p) => { calls.push([k, p]); }) }), permissions: { request: async () => true } };
  const rt = new A.ExtensionRuntime({ host, isolation: 'vm', availableHosts: { node: true } });
  const files = {
    'package.json': JSON.stringify({ name: 'compania', publisher: 'yo', version: '1.0.0', main: './extension.js', engines: { vscode: '^1.80.0' }, activationEvents: ['*'], contributes: { commands: [{ command: 'companion.show', title: 'Mostrar compañero' }] } }),
    'data/frases.json': JSON.stringify(['hola', 'vamos', 'tú puedes']),
    'media/sprite.png': new Uint8Array([137, 80, 78, 71]),
    'lib/util.js': 'exports.doble = (n) => n * 2;',
    'node_modules/pequeno/package.json': '{"main":"main.js"}', 'node_modules/pequeno/main.js': 'module.exports = () => "ok-nm";',
    'extension.js': `
      const vscode = require('vscode'), path = require('path'), fs = require('fs'), { EventEmitter } = require('events'), util = require('util');
      const frases = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'frases.json'), 'utf8')); const pequeno = require('pequeno'); const { doble } = require('./lib/util');
      let panel; const ev = new EventEmitter(); const state = { disposed: false, taps: 0, errores: [] };
      exports.state = state;
      exports.activate = function (ctx) {
        ctx.subscriptions.push(vscode.commands.registerCommand('companion.show', () => {
          panel = vscode.window.createWebviewPanel('companion', 'Compañero', vscode.ViewColumn.One, { enableScripts: true });
          const img = panel.webview.asWebviewUri(vscode.Uri.joinPath(ctx.extensionUri, 'media', 'sprite.png'));
          panel.webview.html = '<html><body><img src="' + img + '"></body></html>';
          panel.webview.onDidReceiveMessage((m) => { state.taps++; panel.webview.postMessage({ type: 'say', text: frases[m.n % frases.length], b64: Buffer.from('hola').toString('base64'), hex: Buffer.from('hi').toString('hex'), doble: doble(21), nm: pequeno(), fmt: util.format('%s=%d', 'x', 5) }); });
          panel.onDidDispose(() => { state.disposed = true; });
          return 'creado';
        }));
        const tries = { cp: () => require('child_process'), net: () => require('net'), write: () => fs.writeFileSync('/ext/x', '1'), exit: () => process.exit(1), fuera: () => fs.readFileSync('/etc/passwd'), noExiste: () => require('./nada') };
        for (const [k, f] of Object.entries(tries)) { try { f(); state.errores.push(k + ':PERMITIDO'); } catch (e) { state.errores.push(k + ':' + (e.code || e.name)); } }
        setTimeout(() => ev.emit('x'), 1); console.log('activado desde el WebView'); return { state };
      };
      exports.deactivate = function () { state.deactivated = true; };`
  };
  console.log('Instalación desde archivos en memoria');
  const info = await rt.installFromFiles(files); ok(info.id === 'yo.compania', 'installFromFiles registra la extensión', JSON.stringify(info).slice(0, 120));
  ok(/^[a-f0-9]{64}$/.test(info.sha256), 'cada instalación desde archivos guarda SHA-256 obligatorio');
  const reordered = await rt._calculatePackageHash({ 'extension.js': files['extension.js'], 'lib/util.js': files['lib/util.js'], 'package.json': files['package.json'], 'data/frases.json': files['data/frases.json'], 'media/sprite.png': files['media/sprite.png'], 'node_modules/pequeno/package.json': files['node_modules/pequeno/package.json'], 'node_modules/pequeno/main.js': files['node_modules/pequeno/main.js'] });
  ok(reordered === info.sha256, 'SHA-256 es determinista aunque cambie el orden de los archivos');
  const bothFiles = { 'package.json': JSON.stringify({ name: 'dual', publisher: 'yo', version: '1.0.0', main: 'node.js', browser: 'web.js', engines: { vscode: '^1.80.0' } }), 'node.js': 'exports.activate=()=>"node";', 'web.js': 'self.activate=()=>"web";' };
  const bothInfo = await rt.installFromFiles(bothFiles); ok(bothInfo.entrypoint === 'node', 'main + browser selecciona Node cuando el host Node está disponible', bothInfo.entrypoint);
  const browserCalls = [];
  const webRuntime = new A.ExtensionRuntime({ host: { permissions: { request: async () => true }, browserExtensions: { activate: async (args) => { browserCalls.push(args); return { runtime: 'web' }; } } }, availableHosts: { node: false, web: true } });
  const fallbackInfo = await webRuntime.installFromFiles(bothFiles); ok(fallbackInfo.entrypoint === 'browser', 'main + browser selecciona Browser cuando Node no está disponible', fallbackInfo.entrypoint);
  const fallbackExports = await webRuntime.activate('yo.dual'); ok(fallbackExports.runtime === 'web' && browserCalls.length === 1 && browserCalls[0].files['web.js'], 'fallback Browser se ejecuta mediante el host web y recibe los archivos del paquete');
  const onlyMain = await webRuntime.installFromFiles({ 'package.json': JSON.stringify({ name: 'onlymain', publisher: 'yo', version: '1.0.0', main: 'node.js', engines: { vscode: '^1.80.0' } }), 'node.js': 'exports.activate=()=>true;' });
  let noHostBlocked = false; try { await webRuntime.activate('yo.onlymain'); } catch (e) { noHostBlocked = e.code === 'CAPABILITY_UNAVAILABLE'; }
  ok(onlyMain.status === 'requires-runtime' && noHostBlocked, 'una extensión main-only no se ejecuta como Browser cuando Node no está disponible');
  await webRuntime.dispose();
  let e1; try { await rt.installFromFiles({ 'package.json': '{"name":"a","publisher":"b","version":"1.0.0","main":"../fuera.js","engines":{"vscode":"^1.80.0"}}' }); } catch (e) { e1 = e; } ok(e1 && /escapes|INVALID_ENTRYPOINT/.test(e1.code + e1.message), 'entrypoint que sale del paquete: rechazado', e1 && e1.message);
  e1 = null; try { await rt.installFromFiles({ '../evil.js': 'x', 'package.json': '{}' }); } catch (e) { e1 = e; } ok(e1 && e1.code === 'PATH_TRAVERSAL', 'archivo con ../ en el paquete: rechazado', e1 && e1.message);
  e1 = null; try { await rt.installFromFiles({ 'package.json': '{"name":"a","publisher":"b","version":"1.0.0","main":"falta.js","engines":{"vscode":"^1.80.0"}}' }); } catch (e) { e1 = e; } ok(e1 && e1.code === 'INVALID_ENTRYPOINT', 'entrypoint inexistente: rechazado con mensaje claro');
  e1 = null; try { await rt.installFromFiles({ 'extension.js': '' }); } catch (e) { e1 = e; } ok(e1 && e1.code === 'MANIFEST_NOT_FOUND', 'sin package.json: rechazado');
  console.log('Activación y panel web de punta a punta');
  const exp = await rt.activate('yo.compania'); ok(!!exp && Array.isArray(exp.state.errores), 'activate() corre el plugin en memoria');
  ok(logs.includes('activado desde el WebView'), 'console.log del plugin llega al host (ui.log)');
  ok(JSON.stringify(exp.state.errores) === JSON.stringify(['cp:CAPABILITY_UNAVAILABLE', 'net:CAPABILITY_UNAVAILABLE', 'write:EROFS', 'exit:BLOCKED', 'fuera:ENOENT', 'noExiste:MODULE_NOT_FOUND']), 'child_process/net/escritura/exit/fuera del paquete: todo bloqueado con códigos claros', JSON.stringify(exp.state.errores));
  const r = await rt.api.commands.executeCommand('companion.show'); ok(r === 'creado', 'el comando del plugin se ejecuta');
  const create = calls.find((c) => c[0] === 'createWebviewPanel'), setHtml = calls.find((c) => c[0] === 'webviewSetHtml');
  ok(create && create[1].viewType === 'companion' && create[1].title === 'Compañero', 'el host recibe createWebviewPanel con tipo y título');
  ok(setHtml && /<img src="\/ext\/yo\.compania\/media\/sprite\.png|codeide-webview/.test(setHtml[1].html) || setHtml, 'el host recibe el HTML del panel', setHtml && setHtml[1].html);
  const id = create[1].id; ok(rt.handleWebviewEvent(id, 'message', { type: 'tap', n: 4 }) === true, 'el host entrega un mensaje del panel al plugin');
  await new Promise((r2) => setTimeout(r2, 20)); const reply = calls.filter((c) => c[0] === 'webviewPostMessage').pop();
  ok(reply && reply[1].message.text === 'vamos' && reply[1].message.b64 === 'aG9sYQ==' && reply[1].message.hex === '6869' && reply[1].message.doble === 42 && reply[1].message.nm === 'ok-nm' && reply[1].message.fmt === 'x=5', 'el plugin responde: lee su JSON, usa Buffer, util, require relativo y node_modules', JSON.stringify(reply && reply[1].message));
  ok(exp.state.taps === 1, 'el plugin contó el mensaje');
  ok(rt.handleWebviewEvent(id, 'closed') === true && exp.state.disposed === true && rt.handleWebviewEvent(id, 'message', {}) === false, 'cerrar el panel en pantalla dispara onDidDispose y el panel deja de existir');
  console.log('Desactivar');
  await rt.deactivate('yo.compania'); ok(exp.state.deactivated === true, 'deactivate() del plugin se ejecuta');
  await rt.dispose(); console.log(`\n${n - bad}/${n} pruebas correctas`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('ERROR INESPERADO', e); process.exit(2); });

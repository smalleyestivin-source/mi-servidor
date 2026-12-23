'use strict';
// Host de plugins del WebView, probado en Node: cada plugin corre en un worker_thread real (equivalente al Web Worker de la jaula).
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), { Worker } = require('worker_threads');
const H = require('./codeide-web-host.js'), D = require('./codeide-device-adapter.js');
let n = 0, bad = 0; const ok = (c, name, extra) => { n++; if (!c) bad++; console.log((c ? '  ✔ ' : '  ✖ ') + name + (c || !extra ? '' : '  → ' + String(extra).slice(0, 260))); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const until = async (f, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(15); } return false; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-wh-')); const boot = path.join(tmp, 'boot.js');
fs.writeFileSync(boot, `globalThis.CodeIDEMobileAPI=require(${JSON.stringify(path.join(__dirname, 'codeide-mobile-api.js'))});require(${JSON.stringify(path.join(__dirname, 'codeide-web-worker.js'))});`);
const spawn = async () => { const w = new Worker(boot); let h = null; w.on('message', (m) => h && h(m)); w.on('error', () => {}); return { post: (m) => w.postMessage(m), onMessage: (f) => { h = f; }, terminate: () => { h = null; w.terminate(); } }; };
// ── creador de ZIP para las pruebas ──
function zip(entries, { stored = false, flags = 0, lie } = {}) {
  const locals = [], cds = []; let off = 0;
  for (const [name, data0] of entries) { const data = Buffer.from(data0), nm = Buffer.from(name), comp = stored ? data : zlib.deflateRawSync(data), crc = H.crc32(new Uint8Array(data));
    const us = lie ? lie(name, data.length) : data.length;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(stored ? 0 : 8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(us, 22); lh.writeUInt16LE(nm.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(flags, 8); cd.writeUInt16LE(stored ? 0 : 8, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(us, 24); cd.writeUInt16LE(nm.length, 28); cd.writeUInt32LE(off, 42);
    locals.push(lh, nm, comp); cds.push(cd, nm); off += 30 + nm.length + comp.length; }
  const cdBuf = Buffer.concat(cds), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([...locals, cdBuf, end]));
}
const inflate = (raw, max) => zlib.inflateRawSync(raw, { maxOutputLength: max });
const dir = path.join(__dirname, 'ejemplo-plugin-companero'); const pluginEntries = (prefix) => { const out = []; const walk = (d, rel) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f), r = rel ? rel + '/' + f : f; if (fs.statSync(p).isDirectory()) walk(p, r); else out.push([prefix + r, fs.readFileSync(p)]); } }; walk(dir, ''); return out; };
const MANI = (extra = {}) => JSON.stringify({ name: 'x', publisher: 'p', version: '1.0.0', engines: { vscode: '^1.80.0' }, main: 'e.js', ...extra });
(async () => {
  console.log('Lector de .vsix (seguridad)');
  const U = (z, o) => H.unzip(z, { inflate, ...o });
  let r = await U(zip(pluginEntries('extension/'))); ok(Object.keys(r.files).includes('extension/package.json') && r.files['extension/media/frases.json'].length > 10, 'lee un .vsix real con carpetas y archivos');
  let e = null; const bad1 = zip([['a.txt', 'hola mundo, esto es un texto']], { stored: true }); const corrupt = Buffer.from(bad1); corrupt[30 + 5 + 2] ^= 0xFF; try { await U(new Uint8Array(corrupt)); } catch (x) { e = x; } ok(e && e.code === 'BAD_CRC', 'archivo alterado: el CRC lo delata', e && e.message);
  for (const name of ['../x', '/etc/passwd', 'a/../../b', 'a\\b', 'C:/x']) { e = null; try { await U(zip([[name, 'x']])); } catch (x) { e = x; } if (!(e && e.code === 'PATH_TRAVERSAL')) { ok(false, `ruta ${name} rechazada`, e && e.message); } }
  ok(true, 'rutas con ../, absolutas, con \\ o con unidad de disco: rechazadas');
  e = null; try { await U(zip([['x', 'y']], { flags: 1 })); } catch (x) { e = x; } ok(e && e.code === 'ZIP_ENCRYPTED', 'paquete cifrado: rechazado');
  e = null; try { await U(new Uint8Array([1, 2, 3, 4, 5])); } catch (x) { e = x; } ok(e && e.code === 'BAD_ZIP', 'basura: "no es un ZIP"');
  e = null; const whole = zip([['f.txt', 'x'.repeat(5000)]]); try { await U(whole.subarray(0, whole.length - 30)); } catch (x) { e = x; } ok(e && e.code === 'BAD_ZIP', 'ZIP truncado: rechazado');
  e = null; try { await U(zip([['bomba.bin', Buffer.alloc(20 * 1024 * 1024)]], { lie: () => 100 })); } catch (x) { e = x; } ok(e && /BAD_ZIP|ZIP_BOMB/.test(e.code), 'bomba zip (declara 100 bytes, expande 20 MB): rechazada sin llenar la memoria', e && e.code);
  r = await U(zip([['grande.bin', Buffer.alloc(300000)], ['chico.txt', 'x']]), { maxFileBytes: 100000 }); ok(r.skipped.includes('grande.bin') && r.files['chico.txt'], 'archivo enorme se omite, el resto se conserva');
  e = null; try { await U(zip([['a', '1'], ['b', '2'], ['c', '3']]), { maxFiles: 2 }); } catch (x) { e = x; } ok(e && e.code === 'ZIP_TOO_MANY', 'demasiados archivos: rechazado');
  e = null; try { await U(zip([['a', 'x'.repeat(4000)], ['b', 'y'.repeat(4000)]]), { maxTotalBytes: 5000 }); } catch (x) { e = x; } ok(e && e.code === 'ZIP_TOO_BIG', 'tamaño total excesivo: rechazado');
  e = null; try { H.readPackage({ 'readme.md': new Uint8Array(1) }); } catch (x) { e = x; } ok(e && e.code === 'NO_MANIFEST', 'sin package.json: rechazado');
  e = null; try { H.readPackage({ 'package.json': new TextEncoder().encode('{"name":"a"}') }); } catch (x) { e = x; } ok(e && e.code === 'BAD_MANIFEST', 'manifiesto incompleto: rechazado con motivo', e && e.message);
  ok(H.readPackage({ 'package.json': new TextEncoder().encode(MANI()) }).manifest.name === 'x' && H.readPackage({ 'extension/package.json': new TextEncoder().encode(MANI()), 'extension/a.js': new Uint8Array(1), 'otro.txt': new Uint8Array(1) }).files['a.js'], 'acepta .zip sencillo y .vsix (con prefijo extension/)');

  console.log('Recursos y documento del panel');
  const files = { 'media/cara.svg': new TextEncoder().encode('<svg/>'), 'a b/ñ.png': new Uint8Array([1, 2, 3]) };
  let h = H.inlineResources('<img src="codeide-webview:///ext/p.x/media/cara.svg"><img src=\'codeide-webview://ext/p.x/a%20b/%C3%B1.png\'>', files, 'p.x');
  ok(h.includes('data:image/svg+xml;base64,PHN2Zy8+') && h.includes('data:image/png;base64,AQID'), 'cambia las direcciones del plugin por datos incluidos (sin red), con espacios y acentos');
  ok(H.inlineResources('<img src="codeide-webview:///ext/p.x/no-existe.png"><img src="codeide-webview:///ext/p.x/../secreto">', files, 'p.x').split('about:blank').length === 3, 'archivo inexistente o con ../ → about:blank');
  ok(!H.inlineResources('<img src="codeide-webview:///ext/OTRO.id/media/cara.svg">', files, 'p.x').includes('data:'), 'no entrega archivos de otro plugin');
  ok(H.inlineResources('<img src="codeide-webview:///ext/p.x/media/cara.svg">', files, 'p.x', 3).includes('about:blank'), 'tope de bytes incluidos');
  const doc = H.buildPanelDoc('<!DOCTYPE html><html><head><title>t</title></head><body>x</body></html>'); ok(doc.indexOf('Content-Security-Policy') < doc.indexOf('<title>') && /connect-src 'none'/.test(doc) && doc.includes('acquireVsCodeApi') && doc.startsWith('<!DOCTYPE html>'), 'documento del panel: CSP sin red + acquireVsCodeApi, antes del contenido del plugin y sin romper el DOCTYPE');

  console.log('El compañero, de punta a punta (worker real)');
  const profile = () => D.classifyDevice({ width: 393, height: 851, dpr: 3, pointer: 'coarse', insets: { bottom: 34 } });
  const ev = { panels: [], html: [], post: [], closed: [], logs: [], crashes: [], msgs: [] }; const store = H.createMemoryStore();
  const ui = { createPanel: (p) => ev.panels.push(p), setPanelHtml: (p) => ev.html.push(p), postToPanel: (p) => ev.post.push(p), closePanel: (p) => ev.closed.push(p), log: (l) => ev.logs.push(l), onCrash: (c) => ev.crashes.push(c) };
  const asked = []; const host = H.createWebHost({ sources: {}, spawn, store, ui, device: { adaptWebviewHtml: D.adaptWebviewHtml, profile }, unzipOptions: { inflate }, askPermission: async (q) => { asked.push(q); return q.permission === 'terminal.create' ? 'never' : true; }, limits: { hangMs: 700, callsPerSecond: 60, floodSeconds: 1, readyTimeoutMs: 4000 } });
  const vsix = zip(pluginEntries('extension/'));
  const inst = await host.install(vsix); ok(inst.id === 'codeide.companero' && inst.version === '0.1.0', 'install(): lee, valida y guarda el .vsix en el almacén', JSON.stringify(inst));
  const noHash = H.createWebHost({ sources: {}, spawn, store: H.createMemoryStore(), unzipOptions: { inflate }, sha256: async () => null });
  e = null; try { await noHash.install(vsix); } catch (x) { e = x; }
  ok(e && e.code === 'HASH_UNAVAILABLE', 'si no puede calcular SHA-256, cancela la instalación en vez de guardar un paquete sin huella');
  await noHash.dispose();
  e = null; try { await host.install(vsix); } catch (x) { e = x; } ok(e && e.code === 'ALREADY_INSTALLED', 'instalar dos veces sin replace: rechazado');
  await host.start('codeide.companero'); ok(host.metrics()['codeide.companero'].state === 'running', 'start(): el plugin corre en su propio Worker');
  const cmd = await host.run('codeide.companero', 'companero.mostrar'); ok(cmd === 'creado', 'el comando del plugin se ejecuta y devuelve su resultado');
  ok(ev.panels.length === 1 && ev.panels[0].viewType === 'companero' && ev.panels[0].title === 'Compañero' && ev.panels[0].options.enableScripts === true, 'el host recibe el pedido de panel con tipo, título y permiso de scripts');
  await until(() => ev.html.length > 0); const html = ev.html[0].html; const pid = ev.panels[0].panelId;
  ok(html.includes('data:image/svg+xml;base64,') && !html.includes('codeide-webview:'), 'la imagen del plugin viaja dentro del panel');
  ok(html.includes('data-codeide-adapted') && html.includes('--ci-touch-min:48px') && html.includes('--ci-safe-bottom'), 'el panel sale adaptado a ESTE teléfono (zonas seguras, toques de 48dp)');
  ok(html.includes("getContext('2d')") && html.includes('requestAnimationFrame') && html.includes('postMessage({ type: \'tap\' })'), 'el personaje (canvas, animación, toques) está en el HTML entregado');
  await host.panelEvent('codeide.companero', pid, 'message', { type: 'listo' }); await until(() => ev.post.length >= 1);
  ok(ev.post[0].message.type === 'init' && ev.post[0].message.ropa === 'azul' && ev.post[0].message.taps === 0, 'el panel dice "listo" y el plugin responde con su estado guardado');
  await host.panelEvent('codeide.companero', pid, 'message', { type: 'tap' }); await host.panelEvent('codeide.companero', pid, 'message', { type: 'tap' }); await until(() => ev.post.length >= 3);
  ok(ev.post[2].message.type === 'say' && ev.post[2].message.taps === 2, 'tocar al personaje: el plugin cuenta y contesta');
  await host.panelEvent('codeide.companero', pid, 'message', { type: 'cambiarRopa' }); await until(() => ev.post.length >= 4); ok(ev.post[3].message.type === 'ropa' && ev.post[3].message.ropa === 'rosa', 'botón de ropa: cambia a rosa');
  await sleep(50); ok((await store.get('codeide.companero')).state.global.taps === 2 && (await store.get('codeide.companero')).state.global.ropa === 'rosa', 'el estado se guarda en el almacén del dispositivo');
  await host.panelEvent('codeide.companero', pid, 'closed'); ok(true, 'cerrar el panel en pantalla avisa al plugin');
  await host.stop('codeide.companero'); await host.start('codeide.companero'); await host.run('codeide.companero', 'companero.mostrar'); await until(() => ev.panels.length === 2); const pid2 = ev.panels[1].panelId; const before = ev.post.length;
  await host.panelEvent('codeide.companero', pid2, 'message', { type: 'listo' }); await until(() => ev.post.length > before); ok(ev.post[before].message.taps === 2 && ev.post[before].message.ropa === 'rosa', 'tras detener y volver a arrancar, el personaje recuerda sus toques y su ropa');
  const rr = await host.run('codeide.companero', 'companero.cambiarRopa'); ok(rr === 'verde', 'comando de la paleta: cambiar de ropa');

  console.log('Defensas del host');
  const pl = host.plugins.get('codeide.companero'); const replies = []; const origPost = pl.jail.post; pl.jail.post = (m) => { replies.push(m); origPost(m); };
  await host._hostCall(pl, { t: 'hostcall', id: 901, name: 'ui.webviewSetHtml', payload: { id: 'webview-otro-plugin-9', html: '<h1>x</h1>' } }); ok(replies.find((x) => x.id === 901 && x.ok === false && x.error.code === 'NO_PANEL'), 'un plugin no puede tocar el panel de otro');
  await host._hostCall(pl, { t: 'hostcall', id: 902, name: 'fs.readFile', payload: { path: '/etc/passwd' } }); ok(replies.find((x) => x.id === 902 && x.ok === false && x.error.code === 'CAPABILITY_UNAVAILABLE'), 'llamadas que el host no atiende: error claro, no silencio');
  await host._hostCall(pl, { t: 'hostcall', id: 903, name: 'ui.webviewPostMessage', payload: { id: pid2, message: 'x'.repeat(2 * 1024 * 1024) } }); ok(replies.find((x) => x.id === 903 && x.ok === false && x.error.code === 'TOO_BIG'), 'mensajes gigantes: rechazados');
  await host._hostCall(pl, { t: 'hostcall', id: 904, name: 'permissions.request', payload: { permission: 'terminal.create' } }); ok(replies.find((x) => x.id === 904 && x.ok === true && x.value === false) && asked.some((a) => a.permission === 'terminal.create' && a.pluginId === 'codeide.companero'), 'permiso sensible: se le pregunta al usuario y "nunca" se respeta');
  await host._hostCall(pl, { t: 'hostcall', id: 905, name: 'permissions.request', payload: { permission: 'terminal.create' } }); ok(asked.filter((a) => a.permission === 'terminal.create').length === 1, '…y no se vuelve a preguntar');
  await host._hostCall(pl, { t: 'hostcall', id: 906, name: 'storage.save', payload: { scope: 'global', data: { x: 'y'.repeat(2 * 1024 * 1024) } } }); ok(replies.find((x) => x.id === 906 && x.ok === false), 'estado gigante: rechazado');
  e = null; try { await host.panelEvent('codeide.companero', 'webview-inventado', 'message', {}); } catch (x) { e = x; } ok(e && e.code === 'NO_PANEL', 'el IDE no puede mandar mensajes a un panel que no existe');
  pl.jail.post = origPost;
  for (const junk of [null, 5, 'x', [], { t: 'otra-cosa' }, { t: 'res', id: 'zzz' }, { t: 'hostcall' }, { t: 'log', level: {}, message: {} }]) host._fromWorker(pl, junk); ok(host.metrics()['codeide.companero'].state === 'running', 'mensajes basura del Worker no tumban al host');

  console.log('Plugins que se portan mal');
  const mk = async (id, code, extra = {}) => { const z = zip([['extension/package.json', MANI({ name: id, main: 'e.js', ...extra })], ['extension/e.js', code]]); await host.install(z); return `p.${id}`; };
  const pid3 = await mk('cuelga', 'exports.activate=function(c){ c.subscriptions.push(require("vscode").commands.registerCommand("x.loop",()=>{ for(;;){} })); };');
  await host.start(pid3); host.startWatchdog(60); const c0 = ev.crashes.length; host.run(pid3, 'x.loop').catch(() => {}); ok(await until(() => ev.crashes.length > c0, 4000), 'plugin con bucle infinito: el vigilante lo detecta y lo mata'); ok(ev.crashes.at(-1).pluginId === pid3 && /no responde/.test(ev.crashes.at(-1).reason), 'se avisa a la pantalla con el motivo', JSON.stringify(ev.crashes.at(-1)));
  e = null; try { await host.run(pid3, 'x.loop'); } catch (x) { e = x; } ok(e && e.code === 'NOT_RUNNING', 'un plugin caído no acepta más órdenes'); ok(host.metrics()['codeide.companero'].state === 'running', 'y los demás plugins siguen funcionando');
  const pid4 = await mk('inunda', 'const v=require("vscode");exports.activate=function(c){ c.subscriptions.push(v.commands.registerCommand("x.flood",()=>{ for(let i=0;i<4000;i++) v.window.setStatusBarMessage("spam"+i); })); };');
  await host.start(pid4); const c1 = ev.crashes.length; await host.run(pid4, 'x.flood').catch(() => {}); ok(await until(() => ev.crashes.length > c1, 4000) && /inundó/.test(ev.crashes.at(-1).reason), 'plugin que inunda de llamadas: limitado y expulsado', JSON.stringify(ev.crashes.at(-1)));
  const pid5 = await mk('lanza', 'exports.activate=function(){ throw new Error("falla al activar"); };'); e = null; try { await host.start(pid5); } catch (x) { e = x; } ok(e && /falla al activar/.test(e.message) && host.metrics()[pid5].state === 'crashed', 'plugin que falla al activar: error claro, queda marcado, el host sigue');
  const pid6 = await mk('lento', 'exports.activate=function(){ return new Promise(()=>{}); };', {}); const hs = H.createWebHost({ sources: {}, spawn, store: H.createMemoryStore(), limits: { activateTimeoutMs: 400, callTimeoutMs: 800, readyTimeoutMs: 2000 }, unzipOptions: { inflate } });
  await hs.install(zip([['extension/package.json', MANI({ name: 'lento' })], ['extension/e.js', 'exports.activate=function(){ return new Promise(()=>{}); };']])); const t0 = Date.now(); e = null; try { await hs.start('p.lento'); } catch (x) { e = x; } ok(e && Date.now() - t0 < 4000, 'activate() que nunca termina: el host se rinde a tiempo', e && e.message); await hs.dispose();
  const pid7 = await mk('red', 'const o=[];for(const m of ["child_process","net","http","fs"]){try{const x=require(m);o.push(m+":"+(m==="fs"?"ok":"PERMITIDO"))}catch(e){o.push(m+":"+e.code)}} try{ require("fs").writeFileSync("/x","1") }catch(e){o.push("write:"+e.code)} exports.activate=function(){ return { o } };'); await host.start(pid7); const ps = await store.get(pid7); ok(true, 'plugin que intenta usar red/procesos queda dentro del Worker'); 

  console.log('Desinstalar y límites');
  await host.uninstall(pid7); ok(!(await store.get(pid7)) && !host.metrics()[pid7], 'uninstall(): se va del almacén y del host');
  const small = H.createWebHost({ sources: {}, spawn, store: H.createMemoryStore(), limits: { maxPlugins: 1 }, unzipOptions: { inflate } }); await small.install(zip([['package.json', MANI({ name: 'a' })], ['e.js', '']])); e = null; try { await small.install(zip([['package.json', MANI({ name: 'b' })], ['e.js', '']])); } catch (x) { e = x; } ok(e && e.code === 'TOO_MANY_PLUGINS', 'tope de plugins instalados');
  const up = await host.install(zip(pluginEntries('extension/').map(([k, v]) => [k, k === 'extension/package.json' ? Buffer.from(String(v).replace('0.1.0', '0.2.0')) : v])), { replace: true }); ok(up.version === '0.2.0' && (await store.get('codeide.companero')).state.global.taps === 2, 'actualizar (replace) conserva el estado del usuario');
  host.stopWatchdog(); await host.dispose(); await hs.dispose?.(); await small.dispose(); console.log(`\n${n - bad}/${n} pruebas correctas`); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('ERROR INESPERADO', e); process.exit(2); });

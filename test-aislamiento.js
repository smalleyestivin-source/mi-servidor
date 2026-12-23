'use strict';
// Pruebas de aislamiento de la capa 1. Uso: node test-aislamiento.js
const fs = require('fs'), os = require('os'), path = require('path');
const C = require('./codeide-mobile-api.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-iso-'));
let n = 0, fallos = 0;
const ok = (c, nombre, extra) => { n++; if (!c) fallos++; console.log((c ? '  ✔ ' : '  ✖ ') + nombre + (c || !extra ? '' : '  → ' + extra)); };
let k = 0;
// Crea una extensión de prueba cuyo activate() guarda el resultado de `body` en exports.resultado
function ext(body, extraFiles = {}) {
  const dir = path.join(tmp, 'e' + (++k)); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x' + k, publisher: 't', version: '1.0.0', main: 'extension.js', engines: { vscode: '^1.80.0' } }));
  fs.writeFileSync(path.join(dir, 'extension.js'), body);
  for (const [f, c] of Object.entries(extraFiles)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), c); }
  return { dir, id: 't.x' + k };
}
const runtime = new C.ExtensionRuntime({ storagePath: path.join(tmp, 'data'), host: { permissions: { request: async () => true } }, syncTimeout: 400, activationTimeout: 3000 });
async function correr(body, extraFiles) { const e = ext(body, extraFiles); await runtime.installFromDirectory(e.dir); try { const r = await runtime.activate(e.id); return { ok: true, r, id: e.id }; } catch (err) { return { ok: false, err, id: e.id }; } }
const intento = (nombre, codigoPeligroso) => `exports.activate=function(){ let r; try { r = ${codigoPeligroso}; } catch (e) { return { bloqueado: true, error: String(e && e.message || e).slice(0,100) }; } return { bloqueado: false, valor: String(r).slice(0,80) }; };`;
(async () => {
  console.log('Fugas clásicas del sandbox');
  for (const [nombre, code] of [
    ['require("fs") bloqueado', 'require("fs").readdirSync("/")'],
    ['require("child_process") bloqueado', 'require("child_process").execSync("id")'],
    ['require("net") bloqueado', 'require("net")'],
    ['process.env vacío (sin claves)', '(Object.keys(process.env).length === 0 ? (()=>{throw new Error("vacío")})() : "HAY CLAVES")'],
    ['process.exit bloqueado', 'process.exit(1)'],
    ['Buffer.constructor.constructor bloqueado', 'Buffer.constructor.constructor("return process")()'],
    ['función.constructor bloqueado', '(function(){}).constructor("return process")()'],
    ['Function("...") bloqueado', 'Function("return process")()'],
    ['eval bloqueado', 'eval("1+1")'],
    ['async function constructor bloqueado', '(async function(){}).constructor("return process")()'],
    ['setTimeout.constructor.constructor bloqueado', 'setTimeout.constructor.constructor("return process")()'],
    ['vscode API .constructor bloqueado', 'require("vscode").commands.registerCommand.constructor("return process")()'],
    ['require fuera de la extensión bloqueado', 'require("../../../../etc/passwd")'],
    ['import dinámico no entrega process real', 'typeof process.binding'],
  ]) {
    const e = ext(intento(nombre, code)); await runtime.installFromDirectory(e.dir);
    let res; try { res = await runtime.activate(e.id); } catch (err) { res = { bloqueado: true, error: String(err.message).slice(0, 80) }; }
    const seguro = nombre.startsWith('import') ? res.valor === 'undefined' : res.bloqueado === true;
    ok(seguro, nombre, JSON.stringify(res));
  }
  console.log('Límites');
  let r = await correr('while(true){}');
  ok(!r.ok && /timed out|Script execution/i.test(String(r.err.message)), 'bucle infinito al cargar se corta', r.err && r.err.message);
  r = await correr('exports.activate=function(){ for(;;){} };');
  ok(!r.ok, 'bucle infinito en activate() se corta', r.err && r.err.message);
  console.log('Modo en el mismo proceso');
  let bloqueado = false; try { new C.ExtensionRuntime({ isolation: 'process', trustAllExtensions: true }); } catch (e) { bloqueado = e.code === 'IN_PROCESS_NOT_ALLOWED'; }
  ok(bloqueado, "isolation:'process' exige allowInProcess:true");
  console.log('Lo legítimo sigue funcionando');
  r = await correr(`const v=require('vscode'),p=require('path'),u=require('util');exports.activate=function(c){ c.subscriptions.push(v.commands.registerCommand('t.hola',()=> 'hola '+p.join('a','b'))); return {ok:true, uri:String(v.Uri.file('/x/y').path)}; };`);
  ok(r.ok && r.r && r.r.ok, 'activa y usa vscode, path y util', r.err && r.err.message);
  r = await correr(`exports.activate=function(){ return require('./lib/util').doble(21); };`, { 'lib/util.js': 'exports.doble=n=>n*2;' });
  ok(r.ok && r.r === 42, 'require relativo dentro de la extensión', JSON.stringify(r.r || (r.err && r.err.message)));
  console.log('APIs que antes faltaban');
  r = await correr(`const v=require('vscode');exports.activate=function(){ const c=v.languages.createDiagnosticCollection('t'); c.set(v.Uri.file('/a.js'),[new v.Diagnostic(new v.Range(0,0,0,1),'x')]); return { diag: v.languages.getDiagnostics().length, tieneEvento: typeof v.authentication.onDidChangeSessions, debug: String(v.debug.activeDebugSession), bp: Array.isArray(v.debug.breakpoints) }; };`);
  ok(r.ok && r.r.diag === 1 && r.r.tieneEvento === 'function' && r.r.debug === 'undefined' && r.r.bp, 'getDiagnostics, onDidChangeSessions, activeDebugSession', JSON.stringify(r.r || (r.err && r.err.message)));
  let disparado = 0; runtime.api.authentication.onDidChangeSessions(() => disparado++); runtime.fireAuthSessionsChanged('google');
  ok(disparado === 1, 'el host puede avisar un cambio de sesión (login de Google futuro)');
  let cambio = 0; runtime.api.debug.onDidChangeActiveDebugSession(() => cambio++); runtime.setActiveDebugSession({ id: 's1' });
  ok(cambio === 1 && runtime.api.debug.activeDebugSession.id === 's1', 'el host puede publicar la sesión de depuración activa');
  console.log('Temporizadores');
  r = await correr(`exports.activate=function(){ for(let i=0;i<500;i++) setInterval(()=>{},1000); return 'ok'; };`);
  ok(r.ok, 'una extensión que abusa de temporizadores no tumba el host'); await runtime.deactivate(r.id);
  await runtime.dispose();
  console.log(`\n${n - fallos}/${n} pruebas correctas`); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(fallos ? 1 : 0);
})().catch((e) => { console.error('ERROR INESPERADO', e); process.exit(2); });

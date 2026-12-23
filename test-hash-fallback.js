'use strict';
// Prueba del SHA-256 de respaldo (sin crypto.subtle ni Node), el caso de un Worker dentro de un iframe aislado.
const crypto = require('crypto'); const vm = require('vm'); const fs = require('fs');
let ok = 0, bad = 0; const t = (c, n, x) => { if (c) ok++; else { bad++; console.log('  ✖ ' + n + (x ? ' → ' + x : '')); } };
const api = require('./codeide-mobile-api.js');
// 1) La función pura coincide con el SHA-256 estándar en muchas longitudes (incluye bordes del relleno: 55, 56, 63, 64, 65...).
const ref = (u8) => crypto.createHash('sha256').update(u8).digest('hex');
let all = true; for (let n = 0; n <= 300; n++) { const b = crypto.randomBytes(n); if (api.sha256Pure(b) !== ref(b)) { all = false; t(false, 'longitud ' + n); } }
t(all, 'coincide con SHA-256 estándar para longitudes 0..300');
t(api.sha256Pure(new Uint8Array(0)) === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'vector conocido: cadena vacía');
t(api.sha256Pure(new TextEncoder().encode('abc')) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'vector conocido: "abc"');
const big = crypto.randomBytes(3 * 1024 * 1024 + 7); t(api.sha256Pure(big) === ref(big), 'coincide con un paquete de ~3 MB');
// 2) Instalar sin require, sin crypto: el escenario del navegador aislado. Debe dar el MISMO hash que en Node.
(async () => {
  const src = fs.readFileSync('./codeide-mobile-api.js', 'utf8');
  const sandbox = { TextEncoder, TextDecoder, Uint8Array, DataView, Uint32Array, URL, console, setTimeout, clearTimeout, Promise, Map, Set, JSON, Math, Date, Object, Array, String, Number, Error, Symbol, Reflect, Proxy, WeakMap, WeakSet, RegExp, Buffer: undefined };
  sandbox.globalThis = sandbox; sandbox.self = sandbox;
  vm.createContext(sandbox); vm.runInContext(src, sandbox, { filename: 'mobile-api-sin-crypto.js' });
  const A = sandbox.CodeIDEMobile || sandbox.CodeIDE || Object.values(sandbox).find((v) => v && typeof v.createExtensionRuntime === 'function' || (v && v.ExtensionRuntime));
  t(!!A, 'cargó la API en un contexto sin require ni crypto');
  const pkg = { 'package.json': JSON.stringify({ name: 'x', publisher: 'p', version: '1.0.0', engines: { vscode: '^1.80.0' }, main: './e.js' }), 'e.js': 'exports.activate=function(){}' };
  let rt; const Rt = A && (A.ExtensionRuntime || (A.createRuntime && null)); 
  if (Rt) { rt = new Rt({ host: { permissions: { request: async () => true } } }); const info = await rt.installFromFiles(pkg, {}); const ext = rt.extensions.get(info.id);
    const enc = new TextEncoder(); const names = Object.keys(pkg).sort(); const h = crypto.createHash('sha256');
    for (const n of names) { const d = enc.encode(pkg[n]), p = enc.encode(n); h.update(enc.encode(`${p.length}:${d.length}:`)); h.update(p); h.update(Buffer.from([0])); h.update(d); h.update(Buffer.from([10])); }
    t(ext.sha256 === h.digest('hex'), 'installFromFiles sin crypto produce el mismo hash que Node', ext.sha256); }
  else t(false, 'no se encontró ExtensionRuntime en el contexto aislado', Object.keys(A || {}).slice(0, 15).join(','));
  console.log(`\n${ok}/${ok + bad} pruebas correctas`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('✖ error', e && e.stack || e); process.exit(1); });
